// La consola y el worker tienen que contar la MISMA empresa.
//
// `src/mvp/companyCharter.ts` existe porque el navegador no puede importar el runtime del worker.
// Duplicar la carta es aceptable sólo si la duplicación no puede divergir: esta prueba compara
// departamento por departamento y paso por paso contra `hive/worker/company-charter.mjs`, y
// además compila el módulo del cliente para ejercitar `buildCompanyView` de verdad (no lee texto
// y supone).
//
// Determinista: sin red, sin base, sin inferencia.

import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEPARTMENTS, SUPERVISION_STEPS } from '../../hive/worker/company-charter.mjs'

const SOURCE = readFileSync('src/mvp/companyCharter.ts', 'utf8')

/** Extrae el literal de un `export const X = [...] as const` y lo evalúa como dato. */
function literal(name) {
  const declaration = SOURCE.search(new RegExp(`export const ${name}\\b`))
  assert.notEqual(declaration, -1, `no se encontró ${name}`)
  // El `[` del tipo (`CompanyDepartment[]`) no es el del literal: se busca después del `=`.
  const equals = SOURCE.indexOf('=', declaration)
  assert.notEqual(equals, -1, `${name} sin asignación`)
  const open = SOURCE.indexOf('[', equals)
  let depth = 0
  let end = -1
  for (let index = open; index < SOURCE.length; index += 1) {
    const char = SOURCE[index]
    if (char === '[') depth += 1
    else if (char === ']') {
      depth -= 1
      if (depth === 0) { end = index + 1; break }
    }
  }
  assert.ok(end > open, `${name} sin cierre`)
  return new Function(`return (${SOURCE.slice(open, end)})`)()
}

const clientDepartments = literal('COMPANY_DEPARTMENTS')
const clientSteps = literal('COMPANY_STEPS')

test('la carta del cliente coincide con la del worker, departamento por departamento', () => {
  assert.equal(clientDepartments.length, DEPARTMENTS.length)
  for (const [index, department] of DEPARTMENTS.entries()) {
    const client = clientDepartments[index]
    assert.equal(client.id, department.id, `orden distinto en ${index}`)
    assert.equal(client.key, department.key, `clave distinta en D${department.id}`)
    assert.equal(client.name, department.name, `nombre distinto en D${department.id}`)
    assert.equal(client.agentKey, department.agent_key, `agente distinto en D${department.id}`)
    assert.equal(client.profileKey, department.profile_key, `perfil distinto en D${department.id}`)
    assert.equal(client.independent, department.independent, `independencia distinta en D${department.id}`)
    assert.equal(client.escalation, department.escalation, `escalamiento distinto en D${department.id}`)
    assert.equal(client.responsibilities, department.charter.length, `carta distinta en D${department.id}`)
    // D1 reporta a la persona; el resto a D1.
    assert.equal(client.reportsTo, department.id === 1 ? 'SUPER_ADMIN' : 'D1')
  }
})

test('la cadena del cliente coincide con la del worker, paso por paso', () => {
  assert.equal(clientSteps.length, SUPERVISION_STEPS.length)
  for (const [index, step] of SUPERVISION_STEPS.entries()) {
    const client = clientSteps[index]
    assert.equal(client.key, step.task_key)
    assert.equal(client.kind, step.kind)
    assert.equal(client.departmentId, step.department_id)
    assert.deepEqual([...client.dependsOn], [...step.depends_on])
  }
  assert.deepEqual(clientSteps.map(step => step.key),
    ['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL', 'SUPER_ADMIN'])
  assert.equal(clientSteps.at(-1).kind, 'HUMAN_GATE')
  assert.equal(clientSteps.at(-1).departmentId, null)
})

test('buildCompanyView declara UNKNOWN sin datos y estados reales con censo (compilado de verdad)', async t => {
  const tsc = 'node_modules/typescript/bin/tsc'
  if (!existsSync(tsc)) {
    t.skip('typescript no instalado en este entorno')
    return
  }
  const outDir = mkdtempSync(join(tmpdir(), 'ugo-company-'))
  try {
    // `--ignoreConfig`: el tsconfig del proyecto excluye este archivo suelto; acá se compila
    // aislado para poder ejecutarlo de verdad en la prueba.
    execFileSync(process.execPath, [tsc, '--ignoreConfig', 'src/mvp/companyCharter.ts', '--target', 'es2022',
      '--module', 'esnext', '--moduleResolution', 'bundler', '--skipLibCheck', '--outDir', outDir],
    { encoding: 'utf8', stdio: 'pipe' })
    const built = readFileSync(join(outDir, 'companyCharter.js'), 'utf8')
    const modulePath = join(outDir, 'companyCharter.mjs')
    execFileSync('cp', [join(outDir, 'companyCharter.js'), modulePath])

    const { buildCompanyView } = await import(`file://${modulePath}`)
    {
      // 1 · Sin instantánea: todo UNKNOWN, nada operativo.
      const empty = buildCompanyView()
      assert.equal(empty.source, 'NO_DATA')
      assert.equal(empty.departmentsTotal, 13)
      assert.equal(empty.operative, 0)
      assert.equal(empty.withEvidence, 0)
      for (const department of empty.departments) {
        assert.equal(department.agentState, 'UNKNOWN')
        assert.equal(department.stateSource, 'NO_DATA')
        assert.equal(department.hasEvidence, false)
      }
      assert.equal(empty.costs.state, 'UNKNOWN')
      assert.equal(empty.planExecutionAuthorized, false)

      // 2 · Con censo sintético: el estado sale de la instantánea y se marca su origen.
      const snapshot = {
        plan_execution_authorized: false,
        emergency: { stop: false },
        departments: [{ id: 1, agents_total: 6, operative: 1, registered: 5, disabled: 0 }],
        activation: [{ department_id: 1, agent_key: 'executive-orchestrator', agent_state: 'OPERATIVE', profile: { key: 'department-executive', revision: 1 }, succeeded_jobs: 2 }],
      }
      const view = buildCompanyView({ snapshot, pendingAuthorizations: 2 })
      const d1 = view.departments.find(department => department.id === 1)
      assert.equal(d1.agentState, 'OPERATIVE')
      assert.equal(d1.stateSource, 'SNAPSHOT')
      assert.equal(d1.hasEvidence, true)
      assert.equal(view.operative, 1)
      assert.equal(view.pendingAuthorizations, 2)
      // Los doce restantes siguen sin dato: no se rellenan por parecido.
      assert.equal(view.departments.filter(department => department.agentState === 'UNKNOWN').length, 12)
      // El gate humano nunca se marca como tarea de agente.
      const gate = view.steps.at(-1)
      assert.equal(gate.kind, 'HUMAN_GATE')
      assert.equal(gate.awaitingHuman, true)
      assert.equal(gate.departmentState, 'UNKNOWN')
      // Y hay un bloqueo por cada departamento sin dato, más el despacho retenido.
      assert.ok(view.blocking.some(item => item.reason === 'AGENT_STATE_UNKNOWN'))
      assert.ok(view.blocking.some(item => item.key === 'SUPER_ADMIN' && item.reason === 'PLAN_EXECUTION_NOT_AUTHORIZED'))

      // 3 · Gasto desconocido no es cero.
      const partial = buildCompanyView({ snapshot, costs: { limit: 10 } })
      assert.equal(partial.costs.state, 'PARTIAL')
      assert.equal(partial.costs.spent, null)
      const known = buildCompanyView({ snapshot, costs: { spent: 1.5, limit: 10 } })
      assert.equal(known.costs.state, 'KNOWN')
      assert.equal(known.costs.spent, 1.5)
      assert.equal(built.length > 0, true)
    }
  } finally {
    rmSync(outDir, { recursive: true, force: true })
  }
})
