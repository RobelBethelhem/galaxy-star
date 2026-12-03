'use client';
// Saved homes: localStorage `gs-fav-props` ({ "GS-P-0142": true }, as in Properties.dc.html), shared by every tab and
// by every page that saves homes (the Properties cards and quick view, the property page's heart).
import { createSavedStore, NO_SAVED } from '../saved-store';

const store = createSavedStore('gs-fav-props', 'home_saved');

export const NO_SAVED_HOMES = NO_SAVED;
export const readSaved = store.read;
export const subscribeSaved = store.subscribe;
export const writeSaved = store.write;

/** The saved homes (none on the server and in the first client render). */
export const useSavedHomes = store.useSaved;

/** Saves or removes one home. */
export const toggleSavedHome = store.toggle;
