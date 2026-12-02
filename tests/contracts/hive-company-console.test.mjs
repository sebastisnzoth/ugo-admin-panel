// Contrato de la pestaña «Empresa» de la consola Super Admin.
//
// Lo que se prohíbe expresamente: pintar una empresa que no existe. La pestaña tiene que
// (1) leer los estados de la instantánea real, (2) mostrar UNKNOWN cuando no hay dato,
// (3) mostrar la cadena D1_INITIAL → D9_QA → D14_AUDIT → D1_FINAL → SUPER_ADMIN con la compuerta
// humana marcada, (4) declarar el coste desconocido como desconocido y (5) no conceder nada.
//
// Es una prueba de contrato sobre el código fuente: no ejecuta React.

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const CONSOLE = readFileSync('src/mvp/HiveConsole.tsx', 'utf8')
const CHARTER = readFileSync('src/mvp/companyCharter.ts', 'utf8')
const COPY = readFileSync('src/mvp/companyCopy.ts', 'utf8')
const CSS = readFileSync('src/mvp/hive-console.css', 'utf8')

test('la pestaña existe, está en la navegación y no reemplaza a las anteriores', () => {
  assert.match(CONSOLE, /type Tab='overview'\|'chat'\|'departments'\|'company'/)
  assert.match(CONSOLE, /setTab\('company'\)/)
  assert.match(CONSOLE, /tab==='company'/)
  for (const tab of ['overview', 'chat', 'departments']) {
    assert.match(CONSOLE, new RegExp(`tab==='${tab}'`), `se rompió la pestaña ${tab}`)
  }
})

test('los estados salen de la instantánea real: sin dato se muestra UNKNOWN', () => {
  // La vista se construye con `live` (la lectura autenticada), no con una lista escrita a mano.
  assert.match(CONSOLE, /buildCompanyView\(\{snapshot:live/)
  // No hay estados afirmados en el JSX: se leen de la vista.
  assert.doesNotMatch(CONSOLE, /agentState==='OPERATIVE'\]/)
  assert.doesNotMatch(CONSOLE, /agents:\s*\[/)
  assert.match(CHARTER, /agentState: CompanyAgentState/)
  assert.match(CHARTER, /stateSource: 'SNAPSHOT' \| 'NO_DATA'/)
  // Sin instantánea, el estado por defecto es UNKNOWN y su origen NO_DATA.
  assert.match(CHARTER, /const state = row && \(KNOWN_STATES as readonly string\[\]\)\.includes\(row\.agent_state\)/)
  assert.match(CHARTER, /: 'UNKNOWN'/)
  assert.match(CHARTER, /stateSource: row \? 'SNAPSHOT' : 'NO_DATA'/)
  // Y la consola usa la etiqueta UNKNOWN del copy en vez de inventar una palabra.
  assert.match(CONSOLE, /co\.stateUnknown/)
  assert.match(CONSOLE, /co\.sourceNoData/)
})

test('la cadena de supervisión se muestra completa, con D1 dos veces y la compuerta humana', () => {
  for (const key of ['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL', 'SUPER_ADMIN']) {
    assert.ok(CHARTER.includes(key), `falta ${key} en la carta del cliente`)
  }
  assert.match(CONSOLE, /company\.steps\.map/)
  assert.match(CONSOLE, /step\.kind==='HUMAN_GATE'\?co\.stepHuman:co\.stepAgent/)
  assert.match(CONSOLE, /co\.awaitingHuman/)
  // La compuerta humana nunca se pinta como tarea de agente ni con agente asignado.
  assert.match(CHARTER, /kind: 'HUMAN_GATE', departmentId: null/)
})

test('los bloqueos, las autorizaciones pendientes y el coste desconocido tienen su lugar', () => {
  assert.match(CONSOLE, /co\.blockingTitle/)
  assert.match(CONSOLE, /company\.blocking\.length/)
  assert.match(CONSOLE, /co\.authorizationsTitle/)
  assert.match(CONSOLE, /pendingAuthorizations/)
  assert.match(CONSOLE, /co\.costsTitle/)
  assert.match(CONSOLE, /co\.costsUnknown/)
  assert.match(CONSOLE, /company\.costs\.state==='KNOWN'/)
  assert.match(CONSOLE, /co\.gateTitle/)
  assert.match(CONSOLE, /company\.planExecutionAuthorized\?co\.gateOn:co\.gateOff/)
})

test('la pestaña no concede autorización ni activa agentes', () => {
  // Nada de escrituras, aprobaciones ni activaciones desde esta vista.
  assert.doesNotMatch(CONSOLE, /activate_agent|activateAgent/)
  assert.doesNotMatch(CONSOLE, /emergency_stop\s*[:=]\s*false/)
  assert.doesNotMatch(CONSOLE, /plan_execution_authorized\s*[:=]\s*true/)
  // El resumen de la pestaña lo dice explícitamente, en los tres idiomas.
  for (const summary of [
    'A consola lê o estado; não ativa agentes nem autoriza execução.',
    'La consola lee el estado; no activa agentes ni autoriza ejecución.',
    'The console reads state; it does not activate agents or authorize execution.',
  ]) {
    assert.ok(COPY.includes(summary), `falta el resumen: ${summary.slice(0, 30)}…`)
  }
})

test('los tres idiomas tienen los textos de la pestaña, sin literales sueltos en el JSX', () => {
  for (const copy of ['CompanyCopy', 'COMPANY_COPY', 'companyCopy']) {
    assert.ok(COPY.includes(copy), `falta ${copy}`)
  }
  for (const key of ['orgTitle', 'departmentsTitle', 'chainTitle', 'blockingTitle', 'authorizationsTitle', 'costsTitle', 'stateUnknown', 'awaitingHuman']) {
    assert.ok(COPY.includes(`${key}:`), `falta la clave ${key}`)
  }
  // Etiqueta de la pestaña traducida en los tres idiomas.
  assert.equal((CONSOLE.match(/company:'(Empresa|Company)'/g) ?? []).length, 3)
})

test('la pestaña es legible: contraste y responsive definidos en el CSS', () => {
  for (const selector of [
    '.ugo-hive-company-grid article',
    '.ugo-hive-company-root',
    '.ugo-hive-company-chain',
    '.ugo-hive-company-blockers',
    '[data-agent-state=OPERATIVE]',
    '[data-agent-state=UNKNOWN]',
  ]) {
    assert.ok(CSS.includes(selector), `falta el estilo ${selector}`)
  }
  assert.ok(CSS.includes('.ugo-hive-company-grid{grid-template-columns:1fr}'), 'la rejilla no colapsa en móvil')
})
