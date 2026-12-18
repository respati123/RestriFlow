# Spec: Ref (nilai dinamis dari response dan request)

Status: disetujui secara lisan di sesi desain. Belum ada kode.

## Konsep

- **Ref** adalah token inline yang bisa ditaruh di field mana pun: URL, header, param, body, auth, dan value variable. Ref terpisah dari variable.
- Untuk dipakai ulang, simpan ref di dalam variable. Contoh: variable `token` berisi ref `response › Auth / login › body › data.token`. Request lain cukup memakai `{{token}}`.
- Definisi ref adalah teks di dalam field, sehingga ikut commit dan push. Nilainya tidak pernah ikut.

## Function v1

- **Response**: body attribute (path), raw body, header (per nama), request URL.
- **Request** (request yang sedang dibuka): name, folder, URL, query parameter, header.
- Cookie dan OAuth 2.0 tidak ada di v1, karena fiturnya belum ada di app.

## Sintaks

Memperluas format yang sudah ada (`{{response.<id>...}}`), sehingga ref lama tetap jalan.

- `{{response.<requestId>.body.$.data.items[0].id}}`
- `{{response.<requestId>.body.$.data.items[0].id|trigger=noHistory}}`
- `{{response.<requestId>.header.Authorization|trigger=expired,maxAge=3600}}`
- `{{response.<requestId>.raw}}`, `{{response.<requestId>.url}}`
- `{{request.name}}`, `{{request.folder}}`, `{{request.url}}`, `{{request.query.page}}`, `{{request.header.X-Id}}`
- Path memakai dot dan index. Bracket `["key"]` belum didukung.
- Request dirujuk lewat ID. Di UI selalu tampil path nama.
- Prefix `request.` ikut dicadangkan, seperti `response.`.

## Penyimpanan response

- File JSON lokal per request dan environment: `responses/<workspaceId>/<requestId>.<envId>.json`. Jika tidak ada environment aktif, pakai `no-env`.
- Maksimal 1 MB per body. Field baru: `url`.
- Semua status 2xx disimpan. Status 4xx dan 5xx tidak menimpa response yang sudah ada.
- Tidak di-sync ke cloud. Tidak masuk SQLite.
- File dihapus saat request atau environment dihapus.
- File format lama (tanpa environment) dibuang. User cukup hit ulang request sumber.

## Trigger behavior

- **Never** (default): kalau belum ada response, request diblokir. Pesan: "Hit <nama request> dulu", dengan tombol untuk membuka request sumber.
- **No History**: kalau belum ada response di environment ini, request sumber dikirim otomatis sekali.
- **When Expired**: request sumber dikirim ulang kalau response lebih tua dari `maxAge` detik.
- **Always** tidak ada di v1.
- Pengaman:
  - Resolve berantai maksimal 3 tingkat.
  - Siklus (A → B → A) menghasilkan error.
  - Kalau request sumber gagal (non-2xx), request asli diblokir dengan pesan dari sumber.
- Saat auto-send: pre- dan post-script request sumber ikut jalan, muncul toast "Sent <nama> first", dan kiriman tercatat di send history.
- Ref yang broken (request dihapus, path tidak ada, body terpotong, atau belum ada response) ditandai merah dan memblokir request dengan pesan spesifik.

## Variable

- Value variable di-resolve satu tingkat, khusus untuk ref. Nested biasa `{{a}}` → `{{b}}` tetap tidak didukung.
- Variable yang value-nya berisi ref tidak bisa ditandai secret. Toggle-nya dinonaktifkan.
- Nilai ref ikut environment aktif. Definisi ref tidak berubah saat ganti environment.
- Variable lama yang bernama `request.*` ditandai error di dialog Variables dengan pesan "Nama ini dicadangkan, ganti nama". Tidak dihapus atau diubah otomatis.

## UI

- **Ctrl+Space** di semua field membuka daftar variable dan function ref. Autocomplete `{{` yang sudah ada tetap jalan.
- Ref tampil sebagai chip, misalnya `ƒ login › data.token`. Chip merah dengan ⚠ kalau broken.
- Klik chip membuka dialog **Edit Ref**:
  - Dropdown Function dan Attribute.
  - Request: combobox yang bisa dicari, format `[Folder] METHOD Name`. Request yang sedang dibuka tidak ditampilkan.
  - Filter dengan suggest per segmen, diambil dari response tersimpan di environment aktif. Untuk header, suggest berupa nama header. Kalau belum ada response, tidak ada suggest, tapi user tetap bisa mengetik manual.
  - Trigger behavior.
  - Live Preview. Nilainya di-mask, dengan tombol show.
- Response viewer: klik kanan field → **Copy as ref**, atau **Save to variable…** (pilih nama dan scope global/environment).

## Script

- `apidocs.vars.get('token')` mengembalikan nilai yang sudah di-resolve. Tidak ada auto-send. Kalau belum ada response, hasilnya `undefined`.
- Post-script tidak bisa membuat atau menimpa ref. `apidocs.vars.set` hanya untuk variable biasa.

## Generate cURL / code

- Ref di-resolve dari response tersimpan saja, tanpa auto-send. Kalau belum ada response, teks ref ditampilkan apa adanya.

## MCP / CLI (`restriflow-dev` dan `restriflow`)

- `request.send` me-resolve ref, termasuk trigger dan pengamannya.
- `request.get` menampilkan ref dalam bentuk yang mudah dibaca, di samping teks mentahnya.
- Nilai yang berasal dari ref di-redact di output `request.get` dan `request.send`. Request tetap dikirim dengan nilai asli.
- Ref dibuat atau diubah lewat `changes.preview`/`apply` (`update_request`) dan `variable.set`. Tidak ada command `ref.*` baru.
- Validasi di sisi tulis: request ID harus ada dan sintaks harus valid.
- Kode desktop yang di-copy ke `mcp/src/sync/desktop/` disinkronkan ulang lewat `mcp/scripts/copy-desktop-sync.mjs`.
- Docs skill `restriflow-desktop` dan `restriflow-documentation.md/.html` di-update.

## Di luar scope v1

- Cookie dan OAuth 2.0 sebagai sumber ref.
- Trigger "Always".
- Perintah `ref.list` / `ref.set` di MCP.
- Bracket path `["key"]` dan filter JSONPath penuh.
- Ref di scope selain request, misalnya collection atau folder.
- E2E Playwright untuk Electron. Ini pekerjaan tersendiri.

## Verifikasi

- Unit test vitest: parser, resolver, trigger, siklus, dan per-environment.
- Test MCP untuk resolver dan redaksi.
- Cek manual di app yang berjalan untuk alur UI.

## Urutan kerja

1. Response store per environment, semua 2xx, dan URL.
2. Parser, resolver, dan trigger, termasuk pengaman.
3. UI: chip, Ctrl+Space, dialog Edit Ref.
4. Response viewer: Copy as ref dan Save to variable.
5. MCP/CLI dan docs.

Langkah 1 dan 2 bisa diuji sendiri sebelum masuk UI.

## Catatan proses

- `AGENTS.md` mensyaratkan branch dari `main` yang sudah up to date. Pekerjaan ini juga mengubah format penyimpanan response, dan itu termasuk "Ask first" di `AGENTS.md`. Persetujuan untuk spec ini dianggap mencakup perubahan tersebut.
- Yang diubah lintas repo: `desktop/` dan `mcp/` masing-masing repo git sendiri. Urutan deploy mengikuti aturan "Changes across repos" di `AGENTS.md` bila ada perubahan API cloud.
