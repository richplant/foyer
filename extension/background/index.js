/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Background entry point. Foyer's profile turns off background idling
// (extensions.background.idle.enabled = false), so this page stays alive.
import { createApp } from './app.js';

createApp(browser).start();
