#!/usr/bin/env bash
# Whether the server's Docker image works: built from this checkout, started as
# a stranger would start it, by the steps and the compose file in
# packages/server/README.md, the admin made from its first invite, a folder with
# a book in it added, and the book listed. Nothing else builds or starts the
# image, so this is the only check that sees the Dockerfile or the compose file.
#
#   tools/check-server-image.sh
#
# Scratch data only, and it cleans up after itself. Needs Docker, Compose and Node.
set -euo pipefail

image=ribbon-server:check
name=
work=$(mktemp -d)
token=

# The compose file, run from a folder of its own, as packages/server/README.md says.
compose() {
  RIBBON_IMAGE="$image" RIBBON_BOOKS="$work/media" RIBBON_UID="$(id -u)" RIBBON_GID="$(id -g)" \
    docker compose --project-name ribbon-check --project-directory "$work/server" \
    --file "$PWD/packages/server/compose.yaml" "$@"
}

cleanup() {
  compose down --volumes >/dev/null 2>&1 || true
  rm -rf "$work" || true
}
trap cleanup EXIT

failed() {
  echo "The server's image failed: $1" >&2
  docker logs --tail 30 "$name" >&2 || true
  exit 1
}

# Ask the server from inside its container: passwords are only taken over HTTPS or from its own machine.
api() {
  docker exec "$name" node -e '
    const [method, at, body, token] = process.argv.slice(1);
    const headers = { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) };
    fetch(`http://127.0.0.1:7766${at}`, { method, headers, ...(body ? { body } : {}) })
      .then(async (r) => {
        const text = await r.text();
        if (!r.ok) throw new Error(`${r.status} ${text}`);
        console.log(text);
      })
      .catch((e) => {
        console.error(String(e.message));
        process.exit(1);
      });
  ' "$1" "$2" "${3:-}" "$token"
}

# One value out of the JSON on stdin, by a path such as job.state.
field() {
  node -e 'let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>{let v=JSON.parse(s);for(const k of process.argv[1].split("."))v=v?.[k];console.log(v??"")})' "$1"
}

docker build -f "${RIBBON_DOCKERFILE:-packages/server/Dockerfile}" -t "$image" .

mkdir -p "$work/server/ribbon-data" "$work/media/Test Author/Tone Book"
# The image's own ffmpeg makes the book, so it's checked too.
docker run --rm --user "$(id -u):$(id -g)" -v "$work/media:/media" --entrypoint ffmpeg "$image" \
  -v error -f lavfi -i sine=frequency=330:duration=5 -c:a libmp3lame -b:a 64k \
  -metadata title="Tone Book" -metadata album="Tone Book" -metadata artist="Test Author" \
  "/media/Test Author/Tone Book/01.mp3"

compose up -d
name=$(compose ps --all --quiet ribbon)

for _ in $(seq 60); do
  api GET /healthz >/dev/null 2>&1 && break
  sleep 1
done
api GET /healthz >/dev/null || failed "it never answered /healthz"
echo "It starts and answers."

code=$(docker logs "$name" 2>&1 | sed -nE 's#.*/invite/([A-Za-z0-9_-]+).*#\1#p' | head -1)
[ -n "$code" ] || failed "it printed no invite"
token=$(api POST "/api/invites/$code/accept" '{"name":"admin","password":"a long enough password"}' | field token)
[ -n "$token" ] || failed "the invite made no admin"
echo "The first invite makes the admin."

job=$(api POST /api/library/import '{"folder":"/media"}' | field job.id)
for _ in $(seq 60); do
  state=$(api GET "/api/jobs/$job" | field job.state)
  [ "$state" = done ] || [ "$state" = failed ] && break
  sleep 1
done
[ "$state" = done ] || failed "adding the folder ended as '$state'"
added=$(api GET "/api/jobs/$job" | field job.progress.added)
[ "$added" = 1 ] || failed "adding the folder added '$added' books, not 1"
echo "It adds a folder with its book, using its own ffmpeg."

title=$(api GET /api/books | field books.0.title)
[ "$title" = "Tone Book" ] || failed "it lists '$title', not Tone Book"
echo "It lists the book."

# Ribbon's own Rust commands, which read-along, MP3 seeking and adding a CBR run.
docker exec "$name" sh -c 'test -x "$RIBBON_EBOOK_TOOL" && test -x "$RIBBON_FRAMES_TOOL" && test -x "$RIBBON_CBR_TOOL"' || failed "its Rust tools are missing"
echo "Its Rust tools are there."

# What draws a PDF's pages for the devices that are sent them (packages/host-node/src/pdf.ts):
# pdf.js brings it as an optional package, with a binary for each system.
docker exec "$name" node -e 'require("@napi-rs/canvas").createCanvas(8, 8).getContext("2d").fillRect(0, 0, 8, 8)' || failed "it cannot draw a PDF's pages"
echo "It can draw a PDF's pages."

# And the photos in them: pdf.js draws a JPEG 2000 picture only with its decoder, read from its package's
# folders, and without it leaves the picture out with no more than a warning. A made PDF with a blue photo
# across its top, drawn as the server draws one, is blue there.
docker exec -w /ribbon/packages/server "$name" node --import tsx --input-type=module -e '
  const { MADE_PHOTO_BLUE, makePdf } = await import("@ribbon/host-node/make-comic");
  const { openPdf } = await import("@ribbon/host-node/pdf");
  const { createCanvas, loadImage } = await import("@napi-rs/canvas");
  await makePdf("/tmp/photo.pdf", { pages: 1, photos: [0] });
  const pdf = await openPdf("/tmp/photo.pdf");
  const page = await loadImage(Buffer.from(await pdf.jpeg(0, 200)));
  await pdf.close();
  const ctx = createCanvas(page.width, page.height).getContext("2d");
  ctx.drawImage(page, 0, 0);
  const seen = ctx.getImageData(page.width / 2, page.height * 0.15, 1, 1).data;
  if (MADE_PHOTO_BLUE.some((c, i) => Math.abs(c - seen[i]) > 30)) throw new Error(`the photo came out as ${[...seen.slice(0, 3)]}`);
' || failed "it draws a PDF's pages without their JPEG 2000 photos"
echo "It draws the photos in a PDF's pages."

echo "The server's image works."
