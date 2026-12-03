'use client';
// Saved projects: localStorage `gs-fav-projs` ({ "sarbet": true }, as in Projects.dc.html), shared by every tab and by
// every page that saves projects (the Projects cards, the project page's heart).
import { createSavedStore } from '../saved-store';

const store = createSavedStore('gs-fav-projs', 'project_saved');

/** The saved projects (none on the server and in the first client render). */
export const useSavedProjects = store.useSaved;

/** Saves or removes one project. */
export const toggleSavedProject = store.toggle;
