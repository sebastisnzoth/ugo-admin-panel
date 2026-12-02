// Estado declarado de TEST para preparar la misión SIN consultar la base.
//
// No es una lectura: es una declaración. Se mantiene aquí, en un solo lugar, para que el script
// de preparación y las pruebas no inventen estados distintos cada uno por su lado.
//
// Lo que dice HOY el entorno TEST (etapa 8/9, no se modifica desde este archivo):
//   · agentes operativos reales: 2 (Hugo y Executive Orchestrator);
//   · D1 executive-orchestrator: OPERATIVE;
//   · el resto de los agentes responsables de la cadena (D9 qa-director, D14 internal-auditor):
//     REGISTERED, es decir con perfil y sin trabajo real demostrado;
//   · perfiles departamentales: revisión 1 (migración 09).
//
// Cambiar esto NO activa agentes: sólo cambia lo que el plan declara. Activarlos es una
// decisión de política que requiere autorización humana explícita.

export const DECLARED_PROFILE_REVISION = 1

export const DECLARED_AGENT_STATES = Object.freeze({
  1: 'OPERATIVE',
  2: 'REGISTERED',
  3: 'REGISTERED',
  4: 'REGISTERED',
  5: 'REGISTERED',
  6: 'REGISTERED',
  7: 'REGISTERED',
  8: 'REGISTERED',
  9: 'REGISTERED',
  10: 'REGISTERED',
  11: 'REGISTERED',
  12: 'REGISTERED',
  14: 'REGISTERED',
})

/** Censo declarado, en la forma que espera `buildCompanyMission`. */
export function declaredCatalog(departments) {
  return departments.map(department => ({
    agent_key: department.agent_key,
    department_id: department.id,
    state: DECLARED_AGENT_STATES[department.id] ?? 'MISSING',
  }))
}

/** Perfiles declarados: revisión 1 y una sola clave por departamento. */
export function declaredKnowledge(departments) {
  return departments.map(department => ({
    knowledge_key: department.profile_key,
    revision: DECLARED_PROFILE_REVISION,
    department_id: department.id,
    kind: 'PROFILE',
  }))
}
