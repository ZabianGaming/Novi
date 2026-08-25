import assert from "node:assert/strict";
import test from "node:test";
import { matchLocalMedia, selectLocalMatches } from "../services/local-media-match.mjs";

const movie = { mediaType: "movie", title: "Avengers: Endgame", year: "2019" };

test("pre-existing movie names tolerate punctuation, folders, and joined words", () => {
  assert.ok(matchLocalMedia("Movies/Avengers Endgame (2019)/Avengers.Endgame.2019.2160p.BluRay.mkv", movie));
  assert.ok(matchLocalMedia("Movies/AvengersEndgame/avengersendgame.1080p.mp4", movie));
  assert.ok(matchLocalMedia("Avengers - Endgame [2019] HEVC.mkv", movie));
  assert.ok(matchLocalMedia("Avengers - Endgame (2019)/Avengers Endgame (2019) - {IMAX} [DSNP][WEBDL-1080p][EAC3 Atmos 5.1][h264]-MZABI.mkv", movie));
});

test("local matching rejects another franchise entry, wrong year, episodes, and extras", () => {
  assert.equal(matchLocalMedia("Avengers Infinity War 2018 2160p.mkv", movie), null);
  assert.equal(matchLocalMedia("Avengers Endgame 2024 1080p.mkv", movie), null);
  assert.equal(matchLocalMedia("Avengers Endgame S01E01.mkv", movie), null);
  assert.equal(matchLocalMedia("Avengers Endgame 2019 trailer.mp4", movie), null);
});

test("series matching supports common episode layouts and absolute anime numbering", () => {
  const request = { mediaType: "series", title: "Tomb Raider King", season: 1, episode: 2, absoluteEpisode: 2 };
  assert.deepEqual(matchLocalMedia("TV/Tomb Raider King/Season 01/Tomb.Raider.King.S01E02.1080p.mkv", request)?.episodeNumber, 2);
  assert.deepEqual(matchLocalMedia("Anime/Tomb Raider King/Tomb Raider King - 002 [1080p].mkv", request)?.episodeNumber, 2);
  assert.equal(matchLocalMedia("TV/Tomb Raider King/Tomb.Raider.King.S01E03.mkv", request), null);
});

test("only the strongest local file is selected for each movie or episode", () => {
  const selected = selectLocalMatches([
    { relativePath: "Movies/Avengers Endgame 2019 720p.mp4", size: 1, modifiedMs: 1 },
    { relativePath: "Movies/Avengers Endgame 2019 2160p.mkv", size: 10, modifiedMs: 2 },
  ], movie);
  assert.equal(selected.length, 1);
  assert.match(selected[0].relativePath, /2160p/);
});
