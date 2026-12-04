import assert from "node:assert/strict";
import { test } from "node:test";
import { selectSubtitleStream } from "../services/subtitle-stream.mjs";

const stream = (index, language, title = "", disposition = {}, codec_name = "subrip") => ({ index, codec_type: "subtitle", codec_name, tags: { language, title }, disposition });
test("embedded subtitle selection honors language before default status", () => { const selected = selectSubtitleStream([stream(1, "spa", "", { default: 1 }), stream(2, "eng")]); assert.equal(selected.index, 2); });
test("subtitle preferences distinguish forced and hearing-impaired tracks", () => { const streams = [stream(1, "eng", "English SDH", { hearing_impaired: 1 }), stream(2, "eng", "English Forced", { forced: 1 }), stream(3, "eng")]; assert.equal(selectSubtitleStream(streams, { preferForced: true }).index, 2); assert.equal(selectSubtitleStream(streams, { preferHearingImpaired: true }).index, 1); });
test("image subtitles report burn-in delivery", () => assert.equal(selectSubtitleStream([stream(4, "eng", "", {}, "hdmv_pgs_subtitle")]).delivery, "burn-in"));
