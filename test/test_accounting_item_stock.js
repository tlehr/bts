'use strict';
const assert=require('assert');
const admin=require('../bts/admin');
const database=require('../bts/database');
describe('Article initial stock',function(){
 let app;
 beforeEach(async()=>{app={db:await database.init_test()};await new Promise((resolve,reject)=>app.db.tournaments.insert({key:'test'},e=>e?reject(e):resolve()));});
 const call=(app,item,id)=>new Promise(resolve=>admin[id?'handle_registration_accounting_item_update':'handle_registration_accounting_item'](app,{respond:(_,err,response)=>resolve({err,response})},{tournament_key:'test',item,item_id:id}));
 it('stores explicit zero, allows editing and clearing, preserves stock for older clients',async()=>{
  let result=await call(app,{name:'Bälle',unit_price:5,initial_stock:'0'});assert.ifError(result.err);const id=result.response.item.id;assert.strictEqual(result.response.item.initial_stock,0);
  result=await call(app,{name:'Bälle',unit_price:5,initial_stock:'12,5'},id);assert.ifError(result.err);assert.equal(result.response.item.initial_stock,12.5);
  result=await call(app,{name:'Bälle',unit_price:6},id);assert.ifError(result.err);assert.equal(result.response.item.initial_stock,12.5);
  result=await call(app,{name:'Bälle',initial_stock:''},id);assert.ifError(result.err);assert.strictEqual(result.response.item.initial_stock,null);
 });
 it('rejects negative and invalid stock without inserting an article',async()=>{
  for(const initial_stock of ['-1','abc','Infinity',true,'1e99']) assert((await call(app,{name:'Test',initial_stock})).err);
  assert.equal((await app.db.tournaments.findOne_async({key:'test'})).accounting_items,undefined);
 });
});
