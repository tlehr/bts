'use strict';
const assert=require('assert');
const fs=require('fs');
const vm=require('vm');
const context={};
vm.runInNewContext(fs.readFileSync(require.resolve('../static/js/accounting_checkout'),'utf8'),context);
const suggestions=total=>Array.from(context.btsAccountingCheckout.cashSuggestions(total));

describe('Cash tender suggestions',function() {
 it('offers the next whole-euro coin and banknote amounts for a whole-euro purchase',function() {
  assert.deepStrictEqual(suggestions(3800),[3900,4000,5000,10000,20000,50000]);
  assert.deepStrictEqual(suggestions(4800),[4900,5000,6000,10000,20000,50000]);
 });
 it('includes cent rounding when needed and keeps each proposal above the price',function() {
  assert.deepStrictEqual(suggestions(3873),[3874,3875,3880,3900,4000,5000,10000,20000,50000]);
  assert.deepStrictEqual(suggestions(3870),[3880,3900,4000,5000,10000,20000,50000]);
 });
 it('supports amounts larger than a single banknote without duplicates or invalid money',function() {
  const amounts=suggestions(52700);
  assert(amounts.includes(60000));assert(amounts.includes(100000));
  for(const total of [1,500,50000,52700,9999999998,9999999999]) {
   const values=suggestions(total);
   assert.equal(new Set(values).size,values.length);
   assert(values.every(value=>Number.isSafeInteger(value)&&value>total&&value<=9999999999));
   assert.deepStrictEqual(values,[...values].sort((a,b)=>a-b));
  }
 });
 it('does not propose amounts for zero, negative, fractional or unsupported totals',function() {
  for(const total of [0,-1,1.5,NaN,Infinity,'3800',10000000000]) assert.deepStrictEqual(suggestions(total),[]);
 });
});
