import assert from "node:assert/strict";
import { test } from "node:test";
import { relatedMovies, selectMovieCollection, releaseOrder, mapMovies, MOVIE_FRANCHISES, relatedGenreSlugs, rankRelatedGenres } from "../modules/discovery/movie-related.ts";
import { TmdbRecommendations } from "../modules/discovery/tmdb-recommendations.ts";

const movie = (tvdbId, year, releaseDate = null) => ({tvdbId, mediaType:"movie",name:`Movie ${tvdbId}`,year,releaseDate,slug:null,imageUrl:null,overview:null,score:0,tmdbId:null,imdbId:null,genres:[],seasons:[],runtime:null,status:null});
const title=movie(1,"2001");
const provider = (overrides={}) => ({ movieCollections:async()=>[{id:108,name:"Fast & Furious",isOfficial:true}],movieCollectionIds:async()=>[1,3,2,3],getTitle:async(type,id)=>movie(id,id===2?"2003":"2006"),browseGenres:async()=>[movie(1,"2001"),movie(2,"2003"),movie(9,"2000")],...overrides });

test("specific genres survive the bounded fallback lookup",()=>{
 assert.deepEqual(relatedGenreSlugs(["action","adventure","drama","fantasy","war"]),["fantasy","war","action","adventure"]);
});
test("fantasy similarities outrank a generic action/adventure/drama overlap",()=>{
 const generic={...movie(2,"2000"),genres:["Action","Adventure","Drama"]};const fantasy={...movie(3,"2000"),genres:["Fantasy","Adventure"]};
 assert.deepEqual(rankRelatedGenres([generic,fantasy],{...title,genres:["Action","Adventure","Drama","Fantasy"]}).map(x=>x.tvdbId),[3,2]);
});

test("collection membership is official metadata, not similarly named arbitrary lists",()=>{
 assert.equal(selectMovieCollection([{id:1,name:"My watched movies",isOfficial:false}]),null);
 assert.deepEqual(selectMovieCollection([{id:13528,name:"Kelvin",isOfficial:true}]),{name:"Star Trek",ids:[23,6755,13528]});
 assert.deepEqual(selectMovieCollection([{id:900,name:"New Franchise",isOfficial:true}]),{name:"New",ids:[900]});
 for(const expected of ["Fast & Furious","James Bond","Star Wars","Wizarding World","Middle-earth","Ice Age"]) assert.ok(MOVIE_FRANCHISES.some(x=>x.name===expected));
});
test("release order deduplicates films and puts unknown dates last",()=>{
 assert.deepEqual(releaseOrder([movie(4,null),movie(3,"2006"),movie(2,"2003","2003-06-01"),movie(2,"2003","2003-06-01"),movie(5,"2003","2003-01-01")]).map(x=>x.tvdbId),[5,2,3,4]);
});
test("rows exclude current film and collection duplicates from recommendations",async()=>{
 const rows=await relatedMovies(title,provider(),["action"]);
 assert.deepEqual(rows.collection.map(x=>x.tvdbId),[2,3]);assert.deepEqual(rows.recommendations.map(x=>x.tvdbId),[9]);assert.equal(rows.recommendationSource,"genres");
});
test("large collections page through every film rather than truncate to recommendation size",async()=>{
 const source=provider({movieCollectionIds:async()=>Array.from({length:27},(_,i)=>i+1)});
 const first=await relatedMovies(title,source,[]);const second=await relatedMovies(title,source,[],undefined,{collectionOffset:first.collectionNextOffset});
 assert.equal(first.collectionTotal,26);assert.equal(first.collection.length+second.collection.length,26);assert.equal(second.collectionNextOffset,null);
});
test("partial collection failures leave other movies and recommendations available",async()=>{
 const rows=await relatedMovies(title,provider({getTitle:async(type,id)=>{if(id===2)throw Error("offline");return movie(id,"2006");}}),["action"]);
 assert.equal(rows.collectionUnavailable,true);assert.deepEqual(rows.collection.map(x=>x.tvdbId),[3]);assert.ok(rows.recommendations.length);
});
test("TMDB failures fall back to genres and a collection failure cannot break recommendations",async()=>{
 const rows=await relatedMovies(title,provider({movieCollections:async()=>{throw Error("offline");}}),["action"],async()=>{throw Error("timeout");});
 assert.equal(rows.collectionUnavailable,true);assert.equal(rows.recommendationSource,"genres");assert.ok(rows.recommendations.length);
});
test("TMDB suggestion order stays intact and collection titles are excluded",async()=>{
 const rows=await relatedMovies(title,provider(),[],async()=>[movie(8,"2010"),movie(2,"2003"),movie(7,"2009")]);
 assert.deepEqual(rows.recommendations.map(x=>x.tvdbId),[8,7]);assert.equal(rows.recommendationSource,"tmdb");
});
test("metadata hydration is bounded to four concurrent requests",async()=>{
 let active=0,max=0;const values=await mapMovies(Array.from({length:12},(_,i)=>i),async i=>{active++;max=Math.max(max,active);await new Promise(r=>setTimeout(r,2));active--;return i;});
 assert.equal(max,4);assert.deepEqual(values.map(x=>x.value),Array.from({length:12},(_,i)=>i));
});
test("TMDB recommendations resolve exact IMDb identities, skip adult/unmapped movies, and cache requests",async()=>{
 const calls=[];const resolved=[];
 const client=new TmdbRecommendations("test-movie-token",async(url,options)=>{
  calls.push(url);assert.equal(options.headers.authorization,"Bearer test-movie-token");
  if(url.includes("/recommendations?"))return Response.json({results:[{id:2},{id:3,adult:true},{id:4}]});
  if(url.includes("movie/2/external_ids"))return Response.json({imdb_id:"tt1234567"});
  return Response.json({imdb_id:null});
 });
 const source={...title,tmdbId:10};const resolve=async id=>{resolved.push(id);return movie(9,"2000");};
 assert.deepEqual((await client.movies(source,resolve)).map(x=>x.tvdbId),[9]);
 await client.movies(source,resolve);assert.equal(calls.length,3);assert.deepEqual(resolved,["tt1234567","tt1234567"]);
});
test("missing TMDB token performs no requests",async()=>{
 const client=new TmdbRecommendations("",async()=>{throw Error("should not fetch");});assert.deepEqual(await client.movies(title,async()=>null),[]);
});
