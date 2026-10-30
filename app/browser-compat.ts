// The root client provider imports these before rendering its subtree. Syntax
// downleveling alone cannot supply missing built-ins on webOS 5 / Chromium 68.
import "core-js/actual/global-this.js";
import "core-js/actual/array/flat.js";
import "core-js/actual/array/flat-map.js";
import "core-js/actual/array/at.js";
import "core-js/actual/object/from-entries.js";
import "core-js/actual/object/has-own.js";
import "core-js/actual/promise/all-settled.js";
import "core-js/actual/string/replace-all.js";
import "core-js/actual/queue-microtask.js";
import { installBrowserWebApis } from "./browser-web-apis.ts";

if (typeof window !== "undefined") installBrowserWebApis();
