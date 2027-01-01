// Copyright Pangur. Part of Pangur's browser extension.
// SPDX-License-Identifier: AGPL-3.0-or-later

// Injected into the tab at Save when the page is a video Pangur cannot hold
// (grab's copy `stream`): the captions the page publishes, read with the
// reader's own session. Bundled as a script whose last value is a promise
// of them; scripting.executeScript waits for it.
import { captionsFor } from "./lib/captions.js";

globalThis.__pangurCaptions = () => captionsFor(document, location.href);
