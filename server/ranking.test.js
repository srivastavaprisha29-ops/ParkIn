import test from 'node:test';
import assert from 'node:assert/strict';
import {rankParking} from './ranking.js';
test('weighted ranking uses distance, price and preferences without inventing ratings',()=>{
 const spots=[{id:'a',total_paise:100,distance_km:9,amenities:[]},{id:'b',total_paise:110,distance_km:1,amenities:['covered']}];
 const result=rankParking(spots,{preferences:['covered']});
 assert.equal(result[0].id,'b');assert.equal(result[0].rankingFactors.amenities,1);
 assert.equal(result[0].rankingFactors.rating,undefined);
 assert.equal(spots[0].recommendationScore,undefined);
});
test('unknown coordinates do not receive distance credit',()=>{
 const result=rankParking([{id:'a',total_paise:100,distance_km:null},{id:'b',total_paise:100,distance_km:1}]);
 assert.equal(result[0].id,'b');
});
test('empty and deterministic ties',()=>{
 assert.deepEqual(rankParking([]),[]);
 assert.equal(rankParking([{id:'b',total_paise:100},{id:'a',total_paise:100}])[0].id,'a');
});
