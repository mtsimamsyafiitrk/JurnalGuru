# Jurnal Mengajar Guru

Aplikasi web (PWA) jurnal mengajar guru untuk madrasah — **Kurikulum Merdeka Kemenag berbasis KBC (Kurikulum Berbasis Cinta)** — dengan absensi siswa yang diisi oleh masing-masing guru mata pelajaran saat masuk kelas.

## Kelas Gabungan — isi sekali, laporan tetap per rombel

Tiap tingkat terbagi menjadi dua rombel (7A & 7B, 8A & 8B, …), tetapi proses
belajarnya berlangsung di **satu ruang**. Karena itu guru **tidak perlu mengisi
dua kali**: pilih kelas **7A+7B**, daftar siswa kedua rombel muncul sekali
(dengan pemisah per rombel), lalu simpan — satu pertemuan, satu kali isi.

Yang tetap **dipisah per rombel**:

| Keluaran | Bentuk pemisahan |
|---|---|
| Rekap absensi (guru & admin) | Dipilih per rombel; hanya siswa rombel itu yang dihitung |
| Excel jurnal sebulan (admin) | Satu pertemuan gabungan → satu baris per rombel, kehadiran masing-masing |
| PDF jurnal bulanan per guru | Kolom Rombel dan H/S/I/A dirinci per rombel pada baris pertemuan yang sama |
| Leger & ekspor Excel nilai | Satu tabel/lembar per rombel, siap disalin ke template RDM |
| Salin kolom nilai / NA / deskripsi | Tombol salin terpisah untuk tiap rombel |
| Rekap nilai admin | Kelengkapan & leger tetap satu baris per guru × mapel × rombel |

Penggabungan diatur admin di **Setelan → Daftar Rombel** (*Gabungkan rombel
setingkat saat pengisian*), dan mengelompokkan rombel berdasarkan angka
tingkatnya. Bila dimatikan, pengisian kembali per rombel seperti semula.
Jurnal dan penilaian lama tidak ikut berubah — semuanya tetap terbaca sesuai
cakupan aslinya.

## Fitur

**Menu ringkas.** Guru: *Beranda · Jurnal · Nilai · Akun* — menu Jurnal berisi
sub-tab *Isi Jurnal · Riwayat · Rekap Absensi*. Admin: *Beranda · Data · Jurnal ·
Nilai · Setelan* — *Data* berisi sub-tab *Guru · Siswa*, *Jurnal* berisi
*Monitor & Verifikasi · Rekap Absensi*, dan *Nilai* berisi rekap nilai serta
ekspor RDM.

### 👨‍🏫 Guru
- **Isi jurnal mengajar** per pertemuan: tanggal, jam ke, kelas (rombel tunggal atau gabungan seperti 7A+7B), mapel, materi/topik, tujuan pembelajaran (TP), kegiatan, metode/model, dan asesmen.
- **Integrasi Nilai Cinta (KBC)**: pilih nilai cinta yang diintegrasikan (Cinta Allah & Rasul-Nya, Cinta Ilmu, Cinta Diri & Sesama, Cinta Lingkungan, Cinta Tanah Air) beserta wujud penerapannya.
- **Absensi siswa** langsung di dalam jurnal: pilih kelas → daftar siswa muncul otomatis (dikelompokkan per rombel bila kelasnya gabungan) → tandai Hadir/Sakit/Izin/Alpa (default Hadir). Rekap kehadiran disimpan per rombel.
- **Riwayat jurnal** per bulan, bisa diedit/dihapus.
- **Ekspor PDF laporan jurnal bulanan**: satu klik dari Jurnal → Riwayat, menghasilkan berkas siap cetak berisi kop madrasah, identitas guru, tabel seluruh pertemuan bulan tersebut (materi, TP, kegiatan/metode/asesmen, nilai KBC, rekap kehadiran), dan kolom tanda tangan guru & kepala madrasah.
- **Rekap absensi** per rombel per bulan (khusus kelas yang diajar sendiri) + ekspor Excel.
- **Nilai siswa (alat bantu input RDM)** — lihat bagian di bawah.
- Pengaturan data guru: data diri, data pendidikan/lulusan, dan kepegawaian (password dikelola admin).

### 📊 Nilai Siswa — alat bantu, bukan pengganti RDM

Rapor resmi tetap terbit dari **RDM (Rapor Digital Madrasah)**. Menu Nilai di sini
berfungsi sebagai *buku nilai guru*: tempat mengolah nilai sepanjang semester,
lalu memindahkannya ke RDM tanpa mengetik ulang satu per satu.

- **Jenis penilaian mengikuti menu Penilaian di RDM** — Formatif/Harian, Sumatif
  Lingkup Materi, dan Sumatif Akhir Semester (SAS, dibatasi satu per mapel per
  semester). Satu penilaian di aplikasi = satu kolom di RDM.
- **Input per kelas + mapel**: daftar siswa muncul otomatis, tinggal isi angka
  0–100. Nilai kosong berarti belum dinilai dan tidak ikut dihitung. Kelas
  gabungan (7A+7B) cukup diisi sekali; leger, salinan kolom, dan ekspornya
  tetap terpisah per rombel mengikuti template RDM.
- **Arsip semester**: mengganti TP/semester di Setelan tidak menghapus data.
  Nilai semester baru dimulai kosong, sedangkan semester lama bisa dibuka lewat
  pilihan *Semester (arsip)* di menu Nilai (guru & admin) dan di Keterlaksanaan —
  hanya untuk dilihat & diekspor. Daftar siswa arsip mengikuti rombel siswa pada
  akhir semester itu (ditelusuri dari riwayat mutasi), jadi tetap benar setelah
  kenaikan kelas.
- **Halaman Nilai dua tab**: *Penilaian* (daftar ringkas, satu tombol
  *Penilaian Baru*, tombol salin per rombel langsung di tiap baris) dan
  *Leger & Ekspor* (pilih rombel lewat tab) — tidak perlu menggulir jauh.
  Penilaian lama yang tercatat terpisah per rombel bisa disatukan dengan tombol
  **Gabungkan**.
- **Urutan siswa bisa disamakan dengan template Excel RDM** (Nama A–Z atau NISN,
  diatur admin) sehingga satu kolom nilai bisa disalin sekaligus tanpa tergeser.
- **Input cepat**: tekan **Enter** untuk pindah ke siswa berikutnya, atau
  **tempel satu kolom dari Excel**/rekap koreksian di kotak siswa pertama —
  nilai otomatis terbagi ke siswa di bawahnya, satu baris satu siswa.
- **Salin per kolom** ke papan klip (satu nilai per baris) — untuk di-*paste*
  langsung ke satu kolom di template RDM. Tersedia juga untuk kolom NA dan deskripsi.
- **Leger & deskripsi**: rata-rata tiap komponen, Nilai Akhir berbobot, predikat
  KKTP, dan **deskripsi capaian otomatis** (menyorot penilaian tertinggi dan
  terendah) yang tinggal disalin ke kolom deskripsi RDM.
- **Ekspor Excel** multi-sheet: `Formatif`, `Sumatif LM`, `SAS`, dan `Leger` —
  satu set lembar per rombel bila kelasnya gabungan (mis. `Leger 7A`, `Leger 7B`).

Nilai Akhir memakai bobot yang diatur admin — **samakan dengan menu Bobot di RDM**.
Komponen yang belum ada nilainya diabaikan dan bobotnya dinormalkan ulang, agar NA
tetap wajar saat semester masih berjalan.

Predikat KKTP memakai empat interval. **Batas tuntas ditetapkan admin per mata
pelajaran** — Matematika dan Akidah Akhlak wajar berbeda — dengan satu angka
default madrasah untuk mapel yang tidak diatur khusus (default 70). Guru tidak
dapat mengubahnya, hanya melihat batas yang berlaku pada mapelnya.

Rentang di atas batas tuntas dibagi tiga. Dengan batas 70: 70–79 Cukup, 80–89
Baik, 90–100 Sangat Baik, dan di bawah 70 Perlu Bimbingan. Predikat dihitung dari
Nilai Akhir yang sudah dibulatkan — angka yang dilaporkan ke RDM — agar angka dan
predikat yang dilihat guru selalu sejalan.

### 🛡️ Admin
- **Kelola akun guru**: tambah/edit/hapus akun, atur mapel yang diampu, atur/reset password guru (guru tidak dapat mengganti password sendiri).
- **Kelola data siswa** (Nama, Rombel, NISN, status): tambah manual atau **upload Excel** (template disediakan), pindah rombel, mutasi keluar, dan **kenaikan kelas** sekali jalan — lihat bagian di bawah.
- **Monitor jurnal** semua guru per tanggal, dengan dua ekspor: **Excel sebulan** (jurnal semua guru) dan **PDF per guru** (laporan bulanan guru terpilih, format sama seperti yang dicetak guru).
- **Rekap** dua tab: **Absensi** seluruh rombel, dan **Nilai** (lihat di bawah). Keduanya bisa diekspor ke Excel.
- **Formulir cetak** untuk guru yang tidak bisa online — lihat bagian di bawah.
- **Pengaturan**: identitas madrasah, tahun pelajaran/semester, kota & nama/NIP kepala madrasah (dipakai pada kop dan kolom tanda tangan PDF), **pengaturan penilaian** (batas tuntas KKTP default + per mapel, bobot Nilai Akhir, urutan siswa pada ekspor), daftar rombel + **penggabungan rombel setingkat saat pengisian**, daftar mapel, akun admin.

#### Data siswa yang bergerak — mutasi, pindah rombel, kenaikan kelas

Data siswa madrasah tidak pernah diam: ada yang pindah sekolah, berhenti di
tengah semester, masuk menyusul, digeser antar rombel, dan setiap akhir tahun
seluruh rombel bergeser satu tingkat. Semua itu ditangani di menu **Siswa**
**tanpa menghapus data** — jurnal, absensi, dan nilai yang terlanjur mencatat
nama siswa tetap utuh.

- **Status siswa** — Aktif, Pindah Sekolah, Berhenti, atau Lulus, lengkap dengan
  tanggal dan keterangan (mis. sekolah tujuan). Siswa non-aktif **berhenti muncul**
  di absensi guru, input nilai, leger, dan lembar daftar hadir cetak, tetapi
  datanya tetap terarsip dan bisa **diaktifkan kembali** bila ternyata ia kembali.
  Rekap absensi bulan berjalan tetap menampilkannya selama absensinya sudah
  terlanjur tercatat, dengan penanda status — jadi angka bulan itu tidak hilang.
- **Mutasi per siswa** (tombol ⇄ pada tiap baris) — satu tempat untuk memindahkan
  rombel sekaligus mengubah status. Setiap perpindahan dicatat pada **riwayat
  mutasi** siswa (terlihat di modal edit), berguna saat mengisi buku induk atau
  laporan mutasi.
- **Mutasi massal** lewat **Setelan → Daftar Rombel → ketuk nama rombel** (atau
  tombol *Kelola* di menu Siswa): centang beberapa siswa lalu pindahkan ke rombel
  mana pun, atau tarik siswa dari rombel lain. Ganti nama rombel juga tersedia dan
  ikut memperbarui seluruh siswanya.
- **Kenaikan Kelas** — proses akhir tahun untuk seluruh madrasah sekali jalan:
  tiap rombel diberi rombel tujuan (otomatis diusulkan 7A→8A, 8A→9A, …), rombel
  tingkat akhir dipilih **Luluskan**, dan siswa yang **tinggal kelas** cukup
  dilepas centangnya. Tersedia opsi sekalian memajukan **tahun pelajaran** ke
  tahun berikutnya semester Ganjil. Siswa yang diluluskan hanya berubah status
  menjadi *Lulus* — leger dan jurnal tahun lalu tetap terbaca.
- **Filter status** pada daftar siswa (Aktif saja / Semua status / Sudah keluar),
  ikut terbawa ke **ekspor Excel** yang kini memuat kolom Status, Tanggal Status,
  dan Keterangan. Kolom **Status** juga dikenali saat upload Excel, dan upload
  ulang siswa lama **tidak menghapus** status mutasinya.

Tombol **Hapus** tetap ada untuk data yang salah input. Untuk siswa yang benar-benar
pindah atau berhenti, gunakan **Mutasi** agar rekap absensi dan nilai lamanya
masih bisa dibaca.

#### Rekap Nilai (menu Nilai admin)

- **Ekspor untuk Input RDM** — admin (yang menginput ke RDM) mengunduh satu
  berkas Excel berisi **satu lembar per mapel** (per rombel × mapel bila semua
  rombel dipilih): No, NISN, Nama, setiap kolom penilaian (`Formatif: …`,
  `Sumatif LM: …`, `SAS: …`), Nilai Akhir, Predikat, dan Deskripsi. Bisa
  difilter satu rombel dan/atau satu mapel. Bila satu mapel di satu rombel
  dinilai lebih dari satu guru, muncul peringatan karena kolomnya digabung.
- **Salin per kolom dari rincian** — di rincian nilai satu guru, tiap
  penilaian, Nilai Akhir, dan Deskripsi punya tombol salin untuk ditempel
  langsung ke kolom RDM.

- **Kelengkapan penilaian** — satu baris per guru × rombel × mapel: berapa
  penilaian tiap jenis sudah dibuat dan berapa persen siswa sudah dinilai.
  Kolom SAS bertanda merah bila Sumatif Akhir Semester belum dibuat, sehingga
  guru yang belum selesai gampang ditagih menjelang tenggat rapor.
- **Rincian nilai per guru** — ketuk satu baris untuk melihat seluruh nilai
  siswa pada mapel itu. **Hanya baca**; perubahan tetap lewat akun gurunya.
- **Leger per rombel lintas mapel** — Nilai Akhir tiap mapel untuk satu rombel,
  dipakai wali kelas dan kurikulum mencocokkan dengan RDM. Angka merah berarti
  di bawah batas tuntas KKTP mapel tersebut.
- **Ekspor Excel gabungan** — satu berkas berisi lembar `Kelengkapan` plus
  lembar leger untuk tiap rombel yang sudah punya nilai.

Rekap ini hanya mencakup tahun pelajaran & semester yang sedang berjalan, sama
seperti menu Nilai milik guru.

#### Berkas akreditasi — verifikasi, keterlaksanaan, PDF bertanda tangan

Jurnal dan nilai disiapkan agar sah dipakai sebagai bukti saat akreditasi:

- **Verifikasi & kunci bulanan** (menu Jurnal admin) — kepala madrasah/admin
  memeriksa jurnal tiap guru per bulan lalu menandainya *Terverifikasi*.
  Jurnal bulan itu langsung **terkunci**: guru tidak bisa mengubah, menambah,
  atau menghapusnya (dijaga `firestore.rules`, bukan hanya tampilan). Ada
  tombol *Verifikasi semua*, dan *Buka kunci* bila perlu koreksi. Status
  verifikasi ikut tercetak di PDF jurnal bulanan.
- **Penanda terlambat diisi** — jurnal yang dibuat lebih dari 3 hari setelah
  tanggal mengajar ditandai di riwayat, detail, Excel (`Diisi Pada`,
  `Terlambat (hari)`), PDF (tanggal pengisian di bawah tanggal mengajar),
  dan kartu verifikasi. Tercatat apa adanya agar transparan bagi asesor.
- **Tindak lanjut asesmen** — kolom baru di form jurnal (remedial/pengayaan),
  ikut tampil di detail, Excel, dan PDF.
- **Keterlaksanaan semester** — jumlah pertemuan per guru × mapel × rombel
  selama semester berjalan, jumlah yang terlambat, dan pertemuan terakhir.
  Guru yang belum punya jurnal tetap tampil (0). Bisa diekspor ke Excel.
- **PDF jurnal per semester** — guru: tombol *PDF semester* di Jurnal → Riwayat; admin:
  pilih periode *Semester berjalan* di *Ekspor seluruh data*.
- **PDF daftar nilai bertanda tangan** — guru (menu Nilai) dan admin (rincian
  nilai) bisa mencetak buku nilai: kop madrasah, seluruh kolom penilaian, NA,
  predikat, deskripsi, dan tanda tangan guru & kepala madrasah.

#### Formulir cetak — untuk guru yang tidak bisa online

Tombol **Formulir cetak** di menu Monitor Jurnal menghasilkan satu berkas PDF
siap fotokopi untuk dipakai sepanjang semester:

- **Lembar jurnal kosong** (A4 landscape) — kolom sama dengan jurnal digital,
  baris dibuat tinggi agar nyaman ditulis tangan, dilengkapi legenda kode KBC
  (1–5) sehingga guru cukup menulis angkanya. Jumlah halaman ditentukan admin
  dan hasilnya **pas** sebanyak itu, dengan blok tanda tangan di halaman terakhir.
- **Lembar daftar hadir per rombel** — **nama siswa sudah tercetak** (bagian
  yang paling merepotkan bila ditulis ulang), dengan kolom pertemuan kosong
  (jumlah kolom diatur admin) plus kolom jumlah H/S/I/A.

Nama guru dan mata pelajaran sengaja **dikosongkan** (titik-titik) agar satu
berkas cukup difotokopi untuk semua guru; identitas madrasah, tahun pelajaran,
semester, dan nama kepala madrasah tetap tercetak otomatis. Isian manual ini
nantinya tinggal disalin ke aplikasi saat guru mendapat koneksi.

## Teknologi
- HTML/CSS/JavaScript murni (tanpa build step) — bisa dihosting di GitHub Pages.
- **Firebase Firestore** sebagai basis data (koleksi berawalan `jm_`).
- PWA: bisa dipasang di HP (Android/iOS) dan desktop.
- SheetJS (dimuat lazy) untuk template/upload/ekspor Excel.
- jsPDF + jsPDF-AutoTable (dimuat lazy, hanya saat tombol ekspor PDF ditekan) untuk laporan jurnal bulanan dan formulir cetak — A4 landscape.

## Struktur Data Firestore

| Koleksi/Dokumen | Isi |
|---|---|
| `jm_akun/{key}` | `{role, username, guruId?, pwHash}` — `key` = `admin` atau `guru_<username>`; hanya admin yang bisa membaca |
| `jm_sesi/{authUid}` | `{akun, pwHash, at}` — sesi login per perangkat |
| `jm_config/sekolah` | `{nama, tahunPelajaran, semester, kota, kepala, nipKepala, kktpMin, kktpMapel{mapel: 0..100}, bobot{formatif,sumatif,sas}, urutSiswa, gabungRombel, rombel[], mapel[]}` |
| `jm_guru/{id}` | `{nama, nip, username, mapel[], …profil}` (tanpa password) |
| `jm_siswa/{id}` | `{nama, rombel, nisn, status:'aktif'\|'pindah'\|'berhenti'\|'lulus', statusTgl, statusKet, riwayat[{tgl,aksi,dari,ke,ket}]}` |
| `jm_verif/{guruId}_{YYYY-MM}` | `{guruId, ym, at}` — verifikasi bulanan; selama ada, jurnal guru bulan itu terkunci |
| `jm_jurnal/{id}` | jurnal (termasuk `tindakLanjut`) + `rombelGabung[]` + `absen{siswaId: H\|S\|I\|A}` + `rekap{H,S,I,A}` + `rekapRombel{rombel:{H,S,I,A}}` |
| `jm_nilai/{id}` | satu kolom penilaian: `{guruId, mapel, rombel, rombelGabung[], tahunPelajaran, semester, jenis, nama, urut, nilai{siswaId: 0..100}}` |

## Keamanan — wajib dipasang

Login memakai **Firebase Auth anonim** + dokumen sesi yang divalidasi
**`firestore.rules`**: hash password disimpan di `jm_akun` yang tidak bisa
dibaca guru, peran admin tidak bisa dipalsukan dari browser, guru hanya bisa
menulis jurnal/nilainya sendiri, dan sesi otomatis tidak berlaku bila
password direset atau akun dihapus. Ini penting agar jurnal & nilai sah
dipakai sebagai bukti akreditasi.

Urutan pemasangan (sekali saja, saat pembaruan ini pertama kali dipakai):

1. **Firebase Console → Authentication → Sign-in method → aktifkan Anonymous.**
   Lakukan *sebelum* versi baru dibuka, karena tanpa ini semua login gagal.
2. Terbitkan versi aplikasi ini.
3. **Admin login sekali.** Aplikasi otomatis memindahkan semua akun lama
   (hash password di `jm_guru` dan `jm_config/admin`) ke `jm_akun`, lalu
   menghapus hash dari `jm_guru`. Username & password tidak berubah.
4. **Firebase Console → Firestore Database → Rules**: hapus seluruh isi lama
   (yang `allow read, write: if request.time < ...`), salin isi
   [`firestore.rules`](firestore.rules), lalu **Publish**. Sebelum langkah ini,
   basis data masih terbuka seperti sebelumnya.

Koleksi aplikasi lain di project yang sama (mis. Daftar Hadir Guru: `att_*`,
`users`, `accessGrants`, …) sengaja dibiarkan terbuka seperti sebelumnya
agar tidak berhenti bekerja — hanya koleksi `jm_*` yang dijaga.

Semua guru akan diminta login ulang sekali (sesi lama di `localStorage` tidak
dipakai lagi).

Aturan diuji dengan Firestore Emulator — lihat `tests/firestore-rules.test.mjs`
(fungsi murni: `node tests/utils.test.mjs`). Bila `firestore.rules` berubah
(mis. pembaruan kunci verifikasi), salin ulang ke Firebase Console.

## Memulai

1. Buka aplikasi, pilih tab **Admin**, login dengan username `admin` dan password default `Madras0h!`.
2. Segera ganti username/password admin di menu **Setelan**.
3. Atur identitas madrasah, tahun pelajaran, kota, nama & NIP kepala madrasah (untuk kop/tanda tangan PDF), **pengaturan penilaian** (batas KKTP default & per mapel, bobot Nilai Akhir, urutan siswa — samakan dengan RDM), daftar rombel, dan daftar mapel.
4. Tambahkan **akun guru** (password awal: `guru123`, bisa diatur sendiri oleh admin saat menambah/mengedit guru).
5. Upload **data siswa** dari Excel (kolom: Nama, Rombel, NISN, dan Status opsional) atau input manual.
6. Guru login dan mulai mengisi jurnal mengajar + absensi.

## Pengembangan Lokal

```bash
# cukup server statis, misalnya:
npx serve .
# atau
python3 -m http.server 8000
```

Lalu buka `http://localhost:8000`.
