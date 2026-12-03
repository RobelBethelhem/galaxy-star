'use client';
// The way back from an article page to the Insights list (src/components/site/list-return.ts): the list remembers its
// URL and the clicks that open an article; the article page's back and close controls return to the list as it was.
import { createListReturn } from '../list-return';

export const insightsListReturn = createListReturn({ name: 'insights', list: '/insights' });
