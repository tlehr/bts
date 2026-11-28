'use strict';
const assert=require('assert');
const stock=require('../static/js/accounting_stock');
describe('Calculated article stock',()=>{
 it('counts charges once, ignores payments and undoes cancelled quantities',()=>{
  const entries=[{id:'one',kind:'charge',item_id:'a',quantity:3},{id:'two',kind:'charge',item_id:'a',quantity:2},{id:'cancel',kind:'charge',is_cancellation:true,voids_entry_id:'two',item_id:'a',quantity:-2},{kind:'payment',item_id:'a',quantity:5}];
  assert.deepEqual(stock([{id:'a',initial_stock:10}],entries).get('a'),{booked:3,current:7});
  entries[0].quantity=4;
  assert.equal(stock([{id:'a',initial_stock:10}],entries).get('a').current,6);
 });
 it('distinguishes missing and zero stock and displays shortages',()=>{
  const result=stock([{id:'a'},{id:'b',initial_stock:0}],[{kind:'charge',item_id:'b',quantity:1}]);
  assert.equal(result.get('a').current,null);assert.equal(result.get('b').current,-1);
 });
 it('includes required positions once and avoids fractional rounding noise',()=>{
  const position={position_id:'required:1:a',item_id:'a',quantity:0.1};
  assert.equal(stock([{id:'a',initial_stock:0.3}],[{kind:'charge',item_id:'a',quantity:0.1}],[position,position]).get('a').current,0.1);
 });
});
