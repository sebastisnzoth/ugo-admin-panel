// Deterministic acceptance gate for the explicit three-control QA task.
// A scoped contract check, NOT a general truth detector.
export function assessQa(prompt,text){
 if(!/tres controles.*idempotencia/is.test(prompt)||!/prueba negativa/i.test(prompt))return {functional_status:"REVIEW_REQUIRED",profile:"GENERAL",reasons:["NO_VERIFIABLE_PROFILE"]}
 const source=String(text??"")
 const headings=[...source.matchAll(/^\s*(?:#{1,6}\s*)?(?:\*\*)?CONTROL\s+([1-3])\s*[:.\-–]/gim)]
 const reasons=[]
 if(headings.length!==3||new Set(headings.map(m=>m[1])).size!==3)return {functional_status:"INCOMPLETE",profile:"QA_IDEMPOTENCY",controls:new Set(headings.map(m=>m[1])).size,reasons:["THREE_DISTINCT_CONTROLS_REQUIRED"]}
 const blocks=Object.fromEntries(headings.map((h,i)=>[h[1],source.slice(h.index,headings[i+1]?.index??source.length)]))
 for(const [id,b] of Object.entries(blocks))if(![/objetivo/i,/mecanismo/i,/resultado esperado/i,/prueba negativa/i].every(r=>r.test(b)))reasons.push("MISSING_FIELDS_"+id)
 if(reasons.length)return {functional_status:"INCOMPLETE",profile:"QA_IDEMPOTENCY",controls:3,reasons}
 // SQL functions return JSON contract codes, not HTTP responses.
 if(/\b(?:HTTP\s*[245]\d\d|200\s+OK|403\s+Forbidden|410\s*\(Gone\)|422\s*\(Unprocessable|error\s+(?:403|409|410|422))\b/i.test(source))reasons.push("UNSUPPORTED_HTTP_CODES")
 if(/enqueue_job/i.test(blocks[1])&&/debe rechazar.*conflicto/i.test(blocks[1])&&!/console_submit_order/i.test(blocks[1]))reasons.push("ENQUEUE_CONFLICT_CONTRACT_MISMATCH")
 if(reasons.length)return {functional_status:"INCORRECT",profile:"QA_IDEMPOTENCY",controls:3,reasons}
 const required=[/idempotency_key/i.test(blocks[1])&&/deduplicated/i.test(blocks[1])&&/job_id/i.test(blocks[1]),/LEASE_EXPIRED/.test(blocks[2])&&/LEASE_LOST/.test(blocks[2])&&/lease_token/i.test(blocks[2]),/TERMINAL_STATE_CANNOT_REQUEUE/.test(blocks[3])&&/SUCCEEDED/.test(blocks[3])&&/FAILED/.test(blocks[3])&&/CANCELLED/.test(blocks[3])]
 return {functional_status:"REVIEW_REQUIRED",profile:"QA_IDEMPOTENCY",controls:3,contract_coverage:required.every(Boolean),reasons:required.every(Boolean)?["STRUCTURAL_CONTRACT_CHECK_PASS_SEMANTIC_REVIEW_REQUIRED"]:["CONTRACT_EVIDENCE_INSUFFICIENT"]}
}
