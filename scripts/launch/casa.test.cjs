const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('CASA shards contain only licence, date and five aircraft specification fields',()=>{
  const root = path.join(__dirname,'../../launch/registry');
  let count=0,mixed=0;
  for(const prefix of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'){
    const data=JSON.parse(fs.readFileSync(path.join(root,prefix+'.json'),'utf8'));
    assert.deepEqual(Object.keys(data).sort(),['aircraft','attribution','date','source']);
    assert.match(data.attribution,/Civil Aviation Safety Authority.*CC BY 4.0/);
    assert.match(data.source,/^https:\/\/www\.casa\.gov\.au\//);
    assert.match(data.date,/^\d{4}-\d{2}-\d{2}$/);
    for(const [mark,fields] of Object.entries(data.aircraft)){
      assert.match(mark,/^[A-Z0-9]{3}$/);
      assert.equal(mark[0],prefix);
      assert.equal(fields.length,5);
      const [make,model,year,category,mtow]=fields;
      for(const field of [make,model,category]){
        assert.equal(typeof field,'string');
        assert.doesNotMatch(field,/[@<>\r\n]/);
        assert(field.length<=80);
      }
      assert(year===null||Number.isInteger(year));
      assert(mtow===null||Number.isInteger(mtow));
      count++;
      if (/\d/.test(mark)) mixed++;
    }
  }
  assert(count>10000);
  assert(mixed>0);
});
