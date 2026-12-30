import {
  McpServer,
  acceptedContent,
  inputRequired,
  inputResponse,
} from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { getCurrentJob, loadRuntimeConfig, UgoMcpError } from "./currentJob.js";
import { getProviderLocation, getService } from "./serviceReads.js";
import { getCurrentUser, getJobHistory, getProviderOffers, getSavedPlaces } from "./contextReads.js";
import { createServiceRequest } from "./serviceRequests.js";
import { startMatching } from "./matching.js";
import { markArrived } from "./arrival.js";
import { acceptJob } from "./acceptJob.js";
import { startRoute } from "./startRoute.js";
import { startWork } from "./startWork.js";
import { finishWork } from "./finishWork.js";
import { approveWork } from "./approveWork.js";
import { confirmCashPayment } from "./confirmCashPayment.js";
import { rateService } from "./rateService.js";
import { getServiceMessages, sendServiceMessage } from "./chat.js";

function jsonToolResult(payload, isError = false) {
  return {
    ...(isError ? { isError: true } : {}),
    content: [{ type: "text", text: JSON.stringify(payload) }],
  };
}

const CONFIRMATION_MANAGER_METHODS = Object.freeze([
  "begin",
  "verify",
  "consumeVerified",
  "claimMutation",
  "completeMutation",
  "markNotRequested",
  "markUnknown",
  "reconcile",
]);

export function hasCompleteConfirmationManager(manager) {
  return Boolean(manager) && CONFIRMATION_MANAGER_METHODS.every(
    method => typeof manager[method] === "function"
  );
}

const CONFIRMATION_RECOVERY_ERROR_CODES = new Set([
  "confirmation_consumption_ambiguous",
  "confirmation_mutation_ambiguous",
  "confirmation_write_ambiguous",
  "confirmation_reconciliation_required",
  "confirmation_store_ambiguous",
  "confirmation_store_unavailable",
  "confirmation_etag_conflict",
]);

function confirmationErrorCode(error) {
  return CONFIRMATION_RECOVERY_ERROR_CODES.has(error?.code)
    ? error.code
    : "confirmation_invalid";
}

export const READ_ONLY_TOOL_NAMES = Object.freeze([
  "ugo_ping",
  "ugo_get_current_job",
  "ugo_get_service",
  "ugo_get_provider_location",
  "ugo_get_current_user",
  "ugo_get_provider_offers",
  "ugo_get_saved_places",
  "ugo_get_job_history",
  "ugo_get_service_messages",
]);

/**
 * @param {{ env?: Record<string, string>, fetchImpl?: typeof fetch, allowWrites?: boolean, allowedTools?: string[] | null, confirmationManager?: object | null, principal?: { kind: string, token: string, userId: string, sessionId: string, clientId: string } | null, bindIdentity?: ((input: unknown) => unknown) | null }} options
 */
export function createUgoActionsServer({
  env = process.env,
  fetchImpl = globalThis.fetch,
  allowWrites = false,
  allowedTools = null,
  confirmationManager = null,
  principal = null,
  bindIdentity = null,
} = {}) {
  // Mutations never fall back to the legacy manager. Read-only servers can be
  // created without one; mutation handlers fail closed below.
  const confirmations = confirmationManager || null;
  const confirmationPrincipal = principal || {
    kind: "stdio",
    token: env.UGO_MCP_USER_ACCESS_TOKEN || "",
  };
  const server = new McpServer(
    {
      name: "ugo-actions",
      version: "0.12.0",
    },
    {
      requestState: {
        verify: async state => {
          if (!confirmations || typeof confirmations.verify !== "function") {
            throw new Error("confirmation_manager_required");
          }
          return confirmations.verify(state, confirmationPrincipal);
        },
      },
      inputRequired: {
        maxRounds: 4,
        roundTimeoutMs: 120_000,
      },
    }
  );

  const mutatingTools = new Set([
    "ugo_create_service_request",
    "ugo_start_matching",
    "ugo_accept_job",
    "ugo_start_route",
    "ugo_mark_arrived",
    "ugo_start_work",
    "ugo_finish_work",
    "ugo_approve_work",
    "ugo_confirm_cash_payment",
    "ugo_rate_service",
    "ugo_send_service_message",
  ]);
  const confirmationLabels = {
    ugo_create_service_request: "crear la solicitud de servicio",
    ugo_start_matching: "iniciar el matching",
    ugo_accept_job: "aceptar la oferta y asignar el trabajo",
    ugo_start_route: "iniciar el traslado",
    ugo_mark_arrived: "marcar la llegada",
    ugo_start_work: "iniciar el trabajo",
    ugo_finish_work: "finalizar el trabajo",
    ugo_approve_work: "aprobar el trabajo",
    ugo_confirm_cash_payment: "confirmar el pago en efectivo",
    ugo_rate_service: "guardar la calificación",
    ugo_send_service_message: "enviar el mensaje",
  };
  const confirmationSchema = z.object({ confirm: z.boolean() }).strict();
  const allowed = allowedTools == null ? null : new Set(allowedTools);
  const registerTool = (name, config, callback) => {
    if (allowed && !allowed.has(name)) return;
    if (!allowWrites && mutatingTools.has(name)) return;
    const handler = mutatingTools.has(name)
      ? async (input, context) => {
          const invalid = code => jsonToolResult(
            { status: "error", code, tool: name },
            true
          );
          if (!confirmations) {
            return invalid("confirmation_manager_required");
          }
          if (!hasCompleteConfirmationManager(confirmations)) {
            return invalid("confirmation_reconciliation_required");
          }
          try {
            // A mutation is never even offered for confirmation with an
            // incomplete or unauthorized runtime destination.
            loadRuntimeConfig(env);
          } catch (error) {
            return invalid(error instanceof UgoMcpError ? error.code : "configuration_invalid");
          }

          const mcpReq = context?.mcpReq;
          let state;
          try {
            state = typeof mcpReq?.requestState === "function"
              ? mcpReq.requestState()
              : undefined;
          } catch {
            return invalid("confirmation_invalid");
          }

          if (state !== undefined) {
            const confirmationContext = {
              tool: name,
              input,
              principal: confirmationPrincipal,
            };
            try {
              // The SDK has already verified the HMAC/TTL. This second check
              // binds the decoded payload to the actual tool and arguments and
              // consumes the server-side pending request exactly once.
              await confirmations.consumeVerified(state, confirmationContext);
            } catch (error) {
              return invalid(confirmationErrorCode(error));
            }

            const rejectAfterConsumption = async code => {
              try {
                await confirmations.markNotRequested(state, confirmationContext);
              } catch {
                return invalid("confirmation_reconciliation_required");
              }
              return invalid(code);
            };

            const responses = mcpReq?.inputResponses;
            if (!responses || typeof responses !== "object" || Array.isArray(responses) ||
                Object.keys(responses).length !== 1 ||
                (mcpReq?.droppedInputResponseKeys?.length ?? 0) > 0) {
              return rejectAfterConsumption("confirmation_invalid");
            }
            const entry = responses.confirm;
            if (!entry || typeof entry !== "object" || Array.isArray(entry) ||
                Object.keys(entry).some(key => key !== "action" && key !== "content")) {
              return rejectAfterConsumption("confirmation_invalid");
            }
            let response;
            try {
              response = inputResponse(responses, "confirm");
            } catch {
              return rejectAfterConsumption("confirmation_invalid");
            }
            if (response.kind === "elicit" && response.action !== "accept") {
              try {
                await confirmations.markNotRequested(state, confirmationContext);
              } catch {
                return invalid("confirmation_reconciliation_required");
              }
              return jsonToolResult(
                { status: "cancelled", code: "confirmation_declined", tool: name },
                true
              );
            }
            let confirmation;
            try {
              confirmation = acceptedContent(responses, "confirm", confirmationSchema);
            } catch {
              return rejectAfterConsumption("confirmation_invalid");
            }
            if (confirmation?.confirm !== true) {
              return rejectAfterConsumption("confirmation_invalid");
            }

            // The manager capability was checked before consumption. Claim is
            // mandatory: no business callback can run without it.
            try {
              await confirmations.claimMutation(state, confirmationContext);
            } catch {
              return invalid("confirmation_reconciliation_required");
            }
            const markUnknownAfterCallback = async () => {
              try {
                // A thrown callback or an ambiguous result is not proof that
                // the business mutation did or did not happen.
                await confirmations.markUnknown(state, confirmationContext, {
                  expectedState: "in_flight",
                });
              } catch {
                // A terminal or ambiguous state still requires reconciliation.
                // Never turn that failure into a callback retry.
              }
            };
            let result;
            try {
              result = await callback(input, context);
            } catch {
              await markUnknownAfterCallback();
              return invalid("confirmation_reconciliation_required");
            }
            if (result?.isError) {
              await markUnknownAfterCallback();
              return invalid("confirmation_reconciliation_required");
            }
            try {
              await confirmations.completeMutation(state, confirmationContext, "succeeded");
            } catch {
              // The callback already ran. Only metadata may be reconciled; the
              // business callback must never be executed a second time.
              await markUnknownAfterCallback();
              return invalid("confirmation_reconciliation_required");
            }
            return result;
          }

          // inputResponses without a server-issued requestState is always
          // attacker-controlled wire material, never an authorization proof.
          // Reject it instead of minting a replacement challenge: a forged
          // response must not be able to disturb a genuine pending flow.
          if (mcpReq?.inputResponses !== undefined ||
              (mcpReq?.droppedInputResponseKeys?.length ?? 0) > 0) {
            return invalid("confirmation_invalid");
          }
          const target = input?.serviceId ?? input?.requestId ?? input?.offerId ?? input?.userId;
          try {
            const requestState = await confirmations.begin({
              tool: name,
              input,
              principal: confirmationPrincipal,
            });
            return inputRequired({
              inputRequests: {
                confirm: inputRequired.elicit({
                  message: `Confirmar ${confirmationLabels[name]} en UGO TEST${target ? ` · ${target}` : ""}?`,
                  requestedSchema: {
                    type: "object",
                    properties: { confirm: { type: "boolean" } },
                    required: ["confirm"],
                    additionalProperties: false,
                  },
                }),
              },
              requestState,
            });
          } catch {
            return invalid("confirmation_unavailable");
          }
        }
      : callback;
    // Edge callers can bind the legacy userId/role input to the identity
    // already verified by Supabase middleware and the canonical UGO profile.
    // This wrapper runs before both read callbacks and mutation confirmation,
    // so a cross-user or role-mismatched input cannot reach business logic.
    const annotations = {
      ...(config.annotations || {}),
      readOnlyHint: !mutatingTools.has(name),
      destructiveHint: mutatingTools.has(name),
      openWorldHint: false,
    };
    server.registerTool(name, { ...config, annotations }, async (input, context) => {
      if (typeof bindIdentity !== "function") return handler(input, context);
      try {
        const boundInput = await bindIdentity(input);
        if (!boundInput) {
          return jsonToolResult(
            { status: "error", code: "identity_mismatch", tool: name },
            true
          );
        }
        return await handler(boundInput, context);
      } catch (error) {
        if (error?.code === "identity_mismatch") {
          return jsonToolResult(
            { status: "error", code: "identity_mismatch", tool: name },
            true
          );
        }
        throw error;
      }
    });
  };

  registerTool(
    "ugo_ping",
    {
      description: "Verifica que UGO Actions MCP esté funcionando",
      inputSchema: z.object({}),
    },
    async () => ({
      content: [
        {
          type: "text",
          text: "UGO Actions MCP OK",
        },
      ],
    })
  );

  registerTool(
    "ugo_get_current_job",
    {
      description:
        "Lee un servicio real autorizado del usuario usando su sesión Supabase. Si hay más de un servicio activo, exige serviceId explícito.",
      inputSchema: z.object({
        userId: z.string().uuid(),
        role: z.enum(["client", "provider"]),
        serviceId: z.string().uuid().optional(),
      }),
    },
    async (input) => {
      try {
        return jsonToolResult(await getCurrentJob(input,{env, fetchImpl}));
      } catch (error) {
        const known = error instanceof UgoMcpError;
        return jsonToolResult(
          {
            status: "error",
            code: known ? error.code : "internal_error",
            message: known ? error.message : "UGO Actions MCP no pudo completar la lectura",
          },
          true
        );
      }
    }
  );


  registerTool(
    "ugo_get_service",
    {
      description:
        "Lee un serviceId exacto autorizado. Requiere identidad y rol explícitos; no resuelve pedidos por número ni por último servicio.",
      inputSchema: z.object({
        userId: z.string().uuid(),
        role: z.enum(["client", "provider"]),
        serviceId: z.string().uuid(),
      }),
    },
    async (input) => {
      try {
        return jsonToolResult(await getService(input,{env, fetchImpl}));
      } catch (error) {
        const known = error instanceof UgoMcpError;
        return jsonToolResult(
          {
            status: "error",
            code: known ? error.code : "internal_error",
            message: known ? error.message : "UGO Actions MCP no pudo leer el servicio",
          },
          true
        );
      }
    }
  );

  registerTool(
    "ugo_get_provider_location",
    {
      description:
        "Lee tracking autorizado del proveedor para un serviceId exacto. No escribe GPS y no inventa ubicación.",
      inputSchema: z.object({
        userId: z.string().uuid(),
        role: z.enum(["client", "provider"]),
        serviceId: z.string().uuid(),
      }),
    },
    async (input) => {
      try {
        return jsonToolResult(await getProviderLocation(input,{env, fetchImpl}));
      } catch (error) {
        const known = error instanceof UgoMcpError;
        return jsonToolResult(
          {
            status: "error",
            code: known ? error.code : "internal_error",
            message: known ? error.message : "UGO Actions MCP no pudo leer el tracking",
          },
          true
        );
      }
    }
  );


  registerTool(
    "ugo_get_current_user",
    {
      description:
        "Lee identidad y perfil operativo seguro del usuario autenticado. No expone email, teléfono, CPF, PIX ni credenciales.",
      inputSchema: z.object({
        userId: z.string().uuid(),
        role: z.enum(["client", "provider"]),
      }),
    },
    async (input) => {
      try {
        return jsonToolResult(await getCurrentUser(input,{env, fetchImpl}));
      } catch (error) {
        const known = error instanceof UgoMcpError;
        return jsonToolResult(
          {
            status: "error",
            code: known ? error.code : "internal_error",
            message: known ? error.message : "UGO Actions MCP no pudo leer el usuario",
          },
          true
        );
      }
    }
  );

  registerTool(
    "ugo_get_provider_offers",
    {
      description:
        "Lee ofertas vigentes del proveedor autenticado usando el RPC seguro de UGO. No expone la dirección exacta del cliente.",
      inputSchema: z.object({
        userId: z.string().uuid(),
        role: z.literal("provider"),
        limit: z.number().int().min(1).max(50).optional(),
      }),
    },
    async (input) => {
      try {
        return jsonToolResult(await getProviderOffers(input,{env, fetchImpl}));
      } catch (error) {
        const known = error instanceof UgoMcpError;
        return jsonToolResult(
          {
            status: "error",
            code: known ? error.code : "internal_error",
            message: known ? error.message : "UGO Actions MCP no pudo leer las ofertas",
          },
          true
        );
      }
    }
  );

  registerTool(
    "ugo_get_saved_places",
    {
      description:
        "Lee los lugares guardados del cliente autenticado con ownership explícito y RLS. No escribe ni cambia el lugar principal.",
      inputSchema: z.object({
        userId: z.string().uuid(),
        role: z.literal("client"),
        limit: z.number().int().min(1).max(50).optional(),
      }),
    },
    async (input) => {
      try {
        return jsonToolResult(await getSavedPlaces(input,{env, fetchImpl}));
      } catch (error) {
        const known = error instanceof UgoMcpError;
        return jsonToolResult(
          {
            status: "error",
            code: known ? error.code : "internal_error",
            message: known ? error.message : "UGO Actions MCP no pudo leer los lugares guardados",
          },
          true
        );
      }
    }
  );

  registerTool(
    "ugo_get_job_history",
    {
      description:
        "Lee el historial reciente del cliente o proveedor autenticado con filtro de ownership y RLS. Devuelve un resumen sin direcciones ni metadata arbitraria.",
      inputSchema: z.object({
        userId: z.string().uuid(),
        role: z.enum(["client", "provider"]),
        limit: z.number().int().min(1).max(50).optional(),
      }),
    },
    async (input) => {
      try {
        return jsonToolResult(await getJobHistory(input,{env, fetchImpl}));
      } catch (error) {
        const known = error instanceof UgoMcpError;
        return jsonToolResult(
          {
            status: "error",
            code: known ? error.code : "internal_error",
            message: known ? error.message : "UGO Actions MCP no pudo leer el historial",
          },
          true
        );
      }
    }
  );


  registerTool(
    "ugo_create_service_request",
    {
      description:
        "Crea una solicitud de servicio propia del Cliente autenticado en TEST. No acepta proveedor, precio, pago, metadata arbitraria ni transiciones; el matching se inicia por separado.",
      inputSchema: z.object({
        userId: z.string().uuid(),
        role: z.literal("client"),
        categoryId: z.string().uuid(),
        requestId: z.string().uuid(),
        description: z.string().min(1).max(2000),
        address: z.string().min(1).max(500),
        scheduledFor: z.string().max(100).optional(),
        urgency: z.boolean().optional(),
      }).strict(),
    },
    async (input) => {
      try {
        return jsonToolResult(await createServiceRequest(input, { env, fetchImpl }));
      } catch (error) {
        const known = error instanceof UgoMcpError;
        return jsonToolResult(
          {
            status: "error",
            code: known ? error.code : "internal_error",
            message: known ? error.message : "UGO MCP no pudo crear la solicitud",
          },
          true
        );
      }
    }
  );

  registerTool(
    "ugo_start_matching",
    {
      description:
        "Inicia el matching canónico de un servicio propio del Cliente en TEST. Si falta ubicación, exige coordenadas y las guarda con el RPC canónico; providerId opcional usa matching dirigido.",
      inputSchema: z.object({
        userId: z.string().uuid(),
        role: z.literal("client"),
        serviceId: z.string().uuid(),
        latitude: z.number().min(-90).max(90).optional(),
        longitude: z.number().min(-180).max(180).optional(),
        providerId: z.string().uuid().optional(),
      }).strict(),
    },
    async (input) => {
      try {
        return jsonToolResult(await startMatching(input, { env, fetchImpl }));
      } catch (error) {
        const known = error instanceof UgoMcpError;
        return jsonToolResult(
          {
            status: "error",
            code: known ? error.code : "internal_error",
            message: known ? error.message : "UGO MCP no pudo iniciar el matching",
          },
          true
        );
      }
    }
  );

  registerTool(
    "ugo_accept_job",
    {
      description:
        "Acepta una oferta exacta del proveedor usando serviceId + offerId explícitos y el RPC canónico aceptar_oferta. TEST-only hasta promover el contrato deuda/agenda a PROD.",
      inputSchema: z.object({
        userId: z.string().uuid(),
        role: z.literal("provider"),
        serviceId: z.string().uuid(),
        offerId: z.string().uuid(),
      }),
    },
    async (input) => {
      try {
        return jsonToolResult(await acceptJob(input,{env, fetchImpl}));
      } catch (error) {
        const known = error instanceof UgoMcpError;
        return jsonToolResult(
          {
            status: "error",
            code: known ? error.code : "internal_error",
            message: known ? error.message : "UGO Actions MCP no pudo aceptar el trabajo",
          },
          true
        );
      }
    }
  );


  registerTool(
    "ugo_start_route",
    {
      description:
        "Inicia el traslado de un proveedor para un serviceId exacto mediante el RPC canónico avanzar_servicio(..., en_camino). TEST-only hasta promover y validar el contrato P0 equivalente en PROD.",
      inputSchema: z.object({
        userId: z.string().uuid(),
        role: z.literal("provider"),
        serviceId: z.string().uuid(),
      }),
    },
    async (input) => {
      try {
        return jsonToolResult(await startRoute(input,{env, fetchImpl}));
      } catch (error) {
        const known = error instanceof UgoMcpError;
        return jsonToolResult(
          {
            status: "error",
            code: known ? error.code : "internal_error",
            message: known ? error.message : "UGO Actions MCP no pudo iniciar el traslado",
          },
          true
        );
      }
    }
  );


  registerTool(
    "ugo_mark_arrived",
    {
      description:
        "Confirma YA LLEGUÉ para un serviceId exacto usando exclusivamente la última ubicación GPS real ya persistida y validación server-side. No acepta lat/lng del modelo.",
      inputSchema: z.object({
        userId: z.string().uuid(),
        role: z.literal("provider"),
        serviceId: z.string().uuid(),
      }),
    },
    async (input) => {
      try {
        return jsonToolResult(await markArrived(input,{env, fetchImpl}));
      } catch (error) {
        const known = error instanceof UgoMcpError;
        return jsonToolResult(
          {
            status: "error",
            code: known ? error.code : "internal_error",
            message: known ? error.message : "UGO Actions MCP no pudo confirmar la llegada",
          },
          true
        );
      }
    }
  );

  registerTool(
    "ugo_start_work",
    {
      description:
        "Inicia el trabajo de un proveedor para un serviceId exacto mediante el RPC canónico avanzar_servicio(..., en_progreso). La evidencia inicial sigue siendo obligatoria y backend-authoritative. TEST-only hasta promover el contrato P0 completo a PROD.",
      inputSchema: z.object({
        userId: z.string().uuid(),
        role: z.literal("provider"),
        serviceId: z.string().uuid(),
      }).strict(),
    },
    async (input) => {
      try {
        return jsonToolResult(await startWork(input,{env, fetchImpl}));
      } catch (error) {
        const known = error instanceof UgoMcpError;
        return jsonToolResult(
          {
            status: "error",
            code: known ? error.code : "internal_error",
            message: known ? error.message : "UGO Actions MCP no pudo iniciar el trabajo",
          },
          true
        );
      }
    }
  );


  registerTool(
    "ugo_finish_work",
    {
      description:
        "Finaliza el trabajo del proveedor para un serviceId exacto mediante el RPC canónico avanzar_servicio(..., esperando_aprobacion). La evidencia final sigue siendo obligatoria y backend-authoritative. TEST-only hasta promover el contrato P0 completo a PROD.",
      inputSchema: z.object({
        userId: z.string().uuid(),
        role: z.literal("provider"),
        serviceId: z.string().uuid(),
      }).strict(),
    },
    async (input) => {
      try {
        return jsonToolResult(await finishWork(input,{env, fetchImpl}));
      } catch (error) {
        const known = error instanceof UgoMcpError;
        return jsonToolResult(
          {
            status: "error",
            code: known ? error.code : "internal_error",
            message: known ? error.message : "UGO Actions MCP no pudo finalizar el trabajo",
          },
          true
        );
      }
    }
  );


  registerTool(
    "ugo_approve_work",
    {
      description:
        "Aprueba el trabajo como cliente para un serviceId exacto mediante aprobar_servicio. En pago electrónico completa y libera; en efectivo sólo aprueba el trabajo y deja YA PAGUÉ como boundary separado. TEST-only hasta promover y validar el hardening de cierre en PROD.",
      inputSchema: z.object({
        userId: z.string().uuid(),
        role: z.literal("client"),
        serviceId: z.string().uuid(),
      }).strict(),
    },
    async (input) => {
      try {
        return jsonToolResult(await approveWork(input,{env, fetchImpl}));
      } catch (error) {
        const known = error instanceof UgoMcpError;
        return jsonToolResult(
          {
            status: "error",
            code: known ? error.code : "internal_error",
            message: known ? error.message : "UGO Actions MCP no pudo aprobar el trabajo",
          },
          true
        );
      }
    }
  );


  registerTool(
    "ugo_confirm_cash_payment",
    {
      description:
        "Confirma YA PAGUÉ para un pago presencial en efectivo de un serviceId exacto del cliente. Sólo corre después de la aprobación del trabajo y verifica que servicio+pago queden cerrados. La deuda/comisión UGO permanece backend-authoritative. TEST-only hasta promover el hardening de cierre a PROD.",
      inputSchema: z.object({
        userId: z.string().uuid(),
        role: z.literal("client"),
        serviceId: z.string().uuid(),
      }).strict(),
    },
    async (input) => {
      try {
        return jsonToolResult(await confirmCashPayment(input,{env, fetchImpl}));
      } catch (error) {
        const known = error instanceof UgoMcpError;
        return jsonToolResult(
          {
            status: "error",
            code: known ? error.code : "internal_error",
            message: known ? error.message : "UGO Actions MCP no pudo confirmar el pago en efectivo",
          },
          true
        );
      }
    }
  );


  registerTool(
    "ugo_rate_service",
    {
      description:
        "Guarda una calificación bilateral para un serviceId exacto ya completado. El cliente califica al proveedor y el proveedor al cliente; identidad del objetivo y autor_tipo se derivan del servicio real. TEST-only hasta promover el contrato bilateral a PROD.",
      inputSchema: z.object({
        userId: z.string().uuid(),
        role: z.enum(["client", "provider"]),
        serviceId: z.string().uuid(),
        score: z.number().int().min(1).max(5),
        comment: z.string().max(500).optional(),
      }).strict(),
    },
    async (input) => {
      try {
        return jsonToolResult(await rateService(input,{env, fetchImpl}));
      } catch (error) {
        const known = error instanceof UgoMcpError;
        return jsonToolResult(
          {
            status: "error",
            code: known ? error.code : "internal_error",
            message: known ? error.message : "UGO Actions MCP no pudo guardar la calificación",
          },
          true
        );
      }
    }
  );



  registerTool(
    "ugo_get_service_messages",
    {
      description:
        "Lee el chat canónico de un serviceId exacto donde el usuario es cliente o proveedor asignado. No accede a mensajes_servicio ni a conversaciones de otros pedidos.",
      inputSchema: z.object({
        userId: z.string().uuid(),
        role: z.enum(["client", "provider"]),
        serviceId: z.string().uuid(),
        limit: z.number().int().min(1).max(200).optional(),
      }).strict(),
    },
    async (input) => {
      try {
        return jsonToolResult(await getServiceMessages(input,{env, fetchImpl}));
      } catch (error) {
        const known = error instanceof UgoMcpError;
        return jsonToolResult(
          {
            status: "error",
            code: known ? error.code : "internal_error",
            message: known ? error.message : "UGO Actions MCP no pudo leer el chat",
          },
          true
        );
      }
    }
  );

  registerTool(
    "ugo_send_service_message",
    {
      description:
        "Envía un mensaje al chat canónico public.mensajes de un serviceId exacto. Deriva emisor y rol de la sesión/RLS, exige clientMessageId para idempotencia y conserva el guard de datos de contacto.",
      inputSchema: z.object({
        userId: z.string().uuid(),
        role: z.enum(["client", "provider"]),
        serviceId: z.string().uuid(),
        content: z.string().min(1).max(800),
        clientMessageId: z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/),
      }).strict(),
    },
    async (input) => {
      try {
        return jsonToolResult(await sendServiceMessage(input,{env, fetchImpl}));
      } catch (error) {
        const known = error instanceof UgoMcpError;
        return jsonToolResult(
          {
            status: "error",
            code: known ? error.code : "internal_error",
            message: known ? error.message : "UGO Actions MCP no pudo enviar el mensaje",
          },
          true
        );
      }
    }
  );

  return server;
}
