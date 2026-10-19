import assert from 'node:assert/strict';
import {test} from 'node:test';
import {formatWatchDuration,readWatchStatistics,recentStatisticsRange,validStatisticsRange,validStatisticsZone} from '../modules/playback/watch-statistics.ts';

test('R25 calendar windows follow saved time zones across midnight, DST and leap days',()=>{
 assert.deepEqual(recentStatisticsRange(new Date('2026-10-19T01:00:00Z'),'America/New_York'),{from:'2026-09-19',to:'2026-10-18'});
 assert.deepEqual(recentStatisticsRange(new Date('2026-10-19T01:00:00Z'),'Asia/Tokyo'),{from:'2026-09-20',to:'2026-10-19'});
 assert.deepEqual(recentStatisticsRange(new Date('2026-03-09T03:00:00Z'),'America/New_York',2),{from:'2026-03-07',to:'2026-03-08'});
 assert.deepEqual(recentStatisticsRange(new Date('2024-03-01T12:00:00Z'),'UTC',2),{from:'2024-02-29',to:'2024-03-01'});
 assert.equal(validStatisticsRange({from:'2024-01-01',to:'2024-12-31'}),true);
 for(const range of [{from:'2024-01-01',to:'2025-01-01'},{from:'2026-02-30',to:'2026-03-01'},{from:'2026-01-02',to:'2026-01-01'},{from:'',to:'2026-01-01'}])assert.equal(validStatisticsRange(range),false);
 assert.equal(validStatisticsZone('UTC'),true);assert.equal(validStatisticsZone('America/New_York'),true);assert.equal(validStatisticsZone('EDT'),false);assert.equal(validStatisticsZone('Invalid/Zone'),false);
});

test('R25 validates ownership and a complete dated response without treating unmeasured playback as runtime',()=>{
 const range={from:'2026-10-18',to:'2026-10-19'};
 const data={userId:'alice',timeZone:'America/New_York',accountSeconds:90000.5,measurementStatus:'observed_only',unmeasuredPlaybackViewings:7,days:[{date:range.from,seconds:90000},{date:range.to,seconds:0.5}]};
 assert.equal(readWatchStatistics(data,'alice',range),data,'A 25-hour DST day is valid');
 for(const patch of [{userId:'bob'},{accountSeconds:'50'},{accountSeconds:Infinity},{unmeasuredPlaybackViewings:-1},{timeZone:'Unknown/City'},{measurementStatus:'estimated'},{days:data.days.slice(1)},{days:[...data.days].reverse()},{days:[{date:range.from,seconds:-1},data.days[1]]}])assert.throws(()=>readWatchStatistics({...data,...patch},'alice',range));
 assert.equal(formatWatchDuration(0),'0s');assert.equal(formatWatchDuration(0.5),'<1 second');assert.equal(formatWatchDuration(3605.99),'1h 5s');assert.equal(formatWatchDuration(90061),'25h 1m 1s');
});
