import type { Host, KnownFile, ScannedFile } from "@ribbon/core/host";

/**
 * The host as an import sees a folder added as one book (docs/SERVER.md,
 * section 5).
 *
 * Ribbon's scanner reads the folder it's given as a library: audio files
 * loose at its top are each a book of their own, as they are at the top of
 * anyone's shelf (core's `groupBooks`). A book's own folder, added by itself,
 * would be as many books as it has files. So the scan is given the folder
 * the book sits in, and reads the book as it would if that folder had been
 * added; this host walks only the book's folder in it, and gives each file's
 * path from the folder above. Nothing else in the folder above is walked.
 */
export function onlyTheBook(host: Host, name: string): Host {
  const prefix = `${name}/`;
  const fromAbove = (f: ScannedFile): ScannedFile => ({ ...f, path: prefix + f.path, cover: f.cover && prefix + f.cover });
  // What the folder above's records already know, of the files in the book's folder.
  const knownInBook = (known: KnownFile[]) => known.filter((k) => k.path.startsWith(prefix)).map((k) => ({ ...k, path: k.path.slice(prefix.length) }));
  return {
    ...host,
    scan: async (above, known, onProgress, onFiles) => {
      const out = await host.scan(host.join(above, name), knownInBook(known), onProgress, onFiles && ((files) => onFiles(files.map(fromAbove))));
      return { ...out, files: out.files.map(fromAbove) };
    },
  };
}
