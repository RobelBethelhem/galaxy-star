'use client';
// An inline script that must run before the first paint (the saved theme, the deferred fonts): the server renders it
// as an ordinary script, which the browser runs while parsing the page. When React later creates the element in the
// browser (the language switch re-mounts the `[locale]` layout), a script it inserts never runs, and React says so in
// development ("Encountered a script tag while rendering React component"). It has no need to run again there (the
// theme class and the declared fonts outlive the navigation), so in the browser it is rendered as a data block,
// which React inserts without the message; suppressHydrationWarning keeps the server's script as it is on the first
// load. The server's HTML is unchanged.
export function InlineScript({ code }: { code: string }) {
  return (
    <script
      type={typeof window === 'undefined' ? undefined : 'application/json'}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: code }}
    />
  );
}
