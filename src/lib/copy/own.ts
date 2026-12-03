// A text that is somebody's own data, not the website's wording: a person's name, title or line of text. It is
// shown as it is stored, whatever "Page text" has published: a wording matches by the exact text, so a reworded
// placeholder ("[Full name]") would rename every person at once. The markup is the same (the text, no element):
//   <b><Own>{person.name}</Own></b>
export const Own = ({ children }: { children: string }): string => children;
