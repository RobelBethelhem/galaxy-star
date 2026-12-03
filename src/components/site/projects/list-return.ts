'use client';
// The way back from a project page to the Projects list (src/components/site/list-return.ts): the list remembers its
// URL and the clicks that open a project; the page's back and close controls return to the list as it was.
import { createListReturn } from '../list-return';

export const projectsListReturn = createListReturn({ name: 'projects', list: '/projects' });
