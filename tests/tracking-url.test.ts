import {test} from 'node:test';
import assert from 'node:assert/strict';
import {extractTrackingUrl} from '../client/src/lib/tracking-url.js';
test('extrai o link de acompanhamento da resposta 202 do destino',()=>{
  assert.equal(extractTrackingUrl(JSON.stringify({status:'queued',trackingUrl:'https://admin.example.test/admin/weekly-cost-review/jobs/run-123'})), 'https://admin.example.test/admin/weekly-cost-review/jobs/run-123');
  assert.equal(extractTrackingUrl(JSON.stringify({trackingUrl:'http://localhost:3001/admin/weekly-cost-review/jobs/run-123'})), 'http://localhost:3001/admin/weekly-cost-review/jobs/run-123');
});
test('ignora respostas antigas, inválidas e links inseguros',()=>{
  for(const body of [null,'','not json','{}','null','[]',JSON.stringify({trackingUrl:'javascript:alert(1)'}),JSON.stringify({trackingUrl:'/relative'}),JSON.stringify({trackingUrl:'https://user:password@example.test/'}),JSON.stringify({trackingUrl:123})]) assert.equal(extractTrackingUrl(body),null);
});
