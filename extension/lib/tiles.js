/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Letter-tile colours per service type, shared by the sidebar and settings. Foyer ships no third-party logos. */
export const TILE_COLOURS = {
  gmail: '#c5221f', outlook: '#0f6cbd', teams: '#5b5fc7', slack: '#4a154b', whatsapp: '#128c7e', discord: '#5865f2',
  protonmail: '#6d4aff', protoncalendar: '#6d4aff', github: '#24292f', nextcloud: '#0082c9', roundcube: '#2a7ab0',
  googlecalendar: '#1a73e8', telegram: '#229ed9', messenger: '#0866ff', generic: '#4a5568',
};

export const tileColour = (type) => TILE_COLOURS[type] ?? TILE_COLOURS.generic;
