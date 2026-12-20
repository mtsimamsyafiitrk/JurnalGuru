// ═══════════════════════════════════════════════════════════════
// JURNAL MENGAJAR GURU — MTs Al Imam Asy-Syafi'i Tarakan
// Kurikulum Merdeka Kemenag berbasis KBC (Kurikulum Berbasis Cinta)
//
// Peran:
//  - Admin : kelola akun guru, data siswa (tambah/ubah/pindah rombel/mutasi
//            keluar/kenaikan kelas), monitor jurnal, rekap absensi,
//            pengaturan sekolah.
//  - Guru  : isi jurnal mengajar + absensi siswa per rombel,
//            riwayat jurnal, rekap absensi, ganti password.
//
// Data Firestore (prefix jm_ agar tidak bentrok dengan data lama):
//  jm_akun/{key}     {role:'admin'|'guru', username, guruId?, pwHash}
//                    key = 'admin' | 'guru_<username>'. Tidak terbaca klien
//                    (lihat firestore.rules) — hanya admin.
//  jm_sesi/{authUid} {akun, pwHash, at} — sesi login per perangkat (Auth anonim)
//  jm_config/sekolah {nama, tahunPelajaran, semester, gabungRombel, rombel[], mapel[]}
//  jm_guru/{id}      {nama, nip, username, mapel[], ...profil}
//  jm_siswa/{id}     {nama, rombel, nisn, status:'aktif'|'pindah'|'berhenti'|
//                     'lulus', statusTgl, statusKet, riwayat[{tgl,aksi,dari,ke,ket}]}
//  jm_jurnal/{id}    {guruId, guruNama, tanggal, jamKe, rombel, rombelGabung[],
//                     mapel, materi, tujuan, kegiatan, metode, asesmen,
//                     kbc[], kbcCatatan, refleksi,
//                     absen{siswaId:H|S|I|A}, rekap{H,S,I,A},
//                     rekapRombel{rombel:{H,S,I,A}}, createdAt, updatedAt}
//  jm_nilai/{id}     satu dokumen = satu kolom penilaian (satu kali penilaian)
//                    {guruId, mapel, rombel, rombelGabung[], tahunPelajaran,
//                     semester, jenis:'formatif'|'sumatif'|'sas', nama, urut,
//                     nilai{siswaId: 0..100}, createdAt, updatedAt}
//
// Kelas gabungan: rombel setingkat (7A & 7B) belajar di satu ruang, jadi guru
// mengisi jurnal/absensi/nilai SEKALI untuk keduanya. Dokumen menyimpan
// rombelGabung[] berisi rombel yang tercakup; seluruh laporan (rekap absensi,
// Excel, PDF, leger, rekap nilai) tetap memecah angkanya per rombel.
//
// Catatan penilaian: aplikasi ini alat bantu guru, BUKAN pengganti RDM.
// Struktur jenis penilaian & urutan siswa sengaja dibuat mengikuti RDM agar
// hasilnya bisa disalin per kolom ke template Excel RDM tanpa tergeser.
// ═══════════════════════════════════════════════════════════════

import {
  fs, auth, doc, getDoc, setDoc, deleteDoc, updateDoc, deleteField, collection, getDocs, query, where,
  signInAnonymously, signOut
} from "./js/firebase.js";
import {
  MONTHS, TODAY, ADMIN_DEFAULT_PW, GURU_DEFAULT_PW,
  KBC_VALUES, METODE_LIST, ASESMEN_LIST, ABSEN_STATUS, ABSEN_MAP, DEFAULT_SEKOLAH,
  NILAI_JENIS, NILAI_JENIS_MAP, URUT_SISWA, SISWA_STATUS, SISWA_STATUS_MAP, MUTASI_LABEL
} from "./js/constants.js";
import {
  hashPw, uid, dk, esc, escArg, fmtTanggal, cmpRombel, cmpNama, hitungRekap,
  num, rata, bulat, kktpDari, urutkanSiswa, deskripsiCapaian,
  tingkatOf, labelKelas, kelasDariRombel, rombelDoc, docPunyaRombel,
  statusSiswa, siswaAktif, rombelNaik, rentangSemester, hariTerlambat
} from "./js/utils.js";
import { showLoading, hideLoading, showToast, showScreen, openModal, closeModal, togglePw } from "./js/ui-helpers.js";
import { ico, initIcons } from "./js/icons.js";
import { buildJurnalBulananPDF, buildJurnalPDF, namaFilePDF, namaBulan, pdfDownload } from "./js/pdf-jurnal.js";
import { buildFormulirPDF, namaFileFormulir } from "./js/pdf-form.js";
import { buildNilaiPDF, namaFileNilai } from "./js/pdf-nilai.js";

// ── STATE ──
let loginRole = 'guru';
let currentUser = null;        // {role:'admin'} | {role:'guru', id, nama, username, mapel[]}
let sekolah = { ...DEFAULT_SEKOLAH };
let guruList = [];
let siswaList = [];
let absenState = {};           // {siswaId: 'H'|'S'|'I'|'A'} untuk form jurnal
let kbcState = new Set();      // nilai KBC terpilih di form jurnal
let editJurnalId = null;
let editJurnalTgl = '';         // tanggal asli jurnal yang sedang diedit (cek kunci bulan)
let editGuruId = null;
let editSiswaId = null;
let mgMapelState = new Set();  // mapel terpilih di modal guru
let aSetState = null;          // salinan pengaturan sekolah saat diedit
let nilaiList = [];            // dokumen jm_nilai milik guru yang login
let nilaiInputState = {};      // {siswaId: '' | angka} saat mengisi satu kolom penilaian
let nilaiDirty = false;        // ada isian nilai yang belum disimpan
let nilaiSemua = [];           // seluruh jm_nilai (admin) — untuk rekap & monitoring
let nilaiSemuaLoaded = false;


// ── FIRESTORE HELPERS ──
async function loadSekolah() {
  const d = await getDoc(doc(fs, 'jm_config', 'sekolah'));
  sekolah = { ...DEFAULT_SEKOLAH, ...(d.exists() ? d.data() : {}) };
}
async function saveSekolahDoc(data) {
  sekolah = { ...sekolah, ...data };
  await setDoc(doc(fs, 'jm_config', 'sekolah'), sekolah);
}
async function getAkun(key) {
  const d = await getDoc(doc(fs, 'jm_akun', key));
  return d.exists() ? d.data() : null;
}
async function loadGuru() {
  const snap = await getDocs(collection(fs, 'jm_guru'));
  guruList = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort(cmpNama);
}
async function loadSiswa() {
  const snap = await getDocs(collection(fs, 'jm_siswa'));
  siswaList = snap.docs.map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => cmpRombel(a.rombel, b.rombel) || cmpNama(a, b));
}
async function jurnalByGuru(guruId) {
  const snap = await getDocs(query(collection(fs, 'jm_jurnal'), where('guruId', '==', guruId)));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
async function jurnalByTanggal(dateKey) {
  const snap = await getDocs(query(collection(fs, 'jm_jurnal'), where('tanggal', '==', dateKey)));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
// Nilai hanya dimuat untuk TP & semester berjalan — data semester lama tidak
// ditampilkan di mana pun, jadi tidak perlu ikut diunduh (hemat kuota baca).
// ── ARSIP SEMESTER ──
// Ganti TP/semester di Setelan tidak menghapus apa pun: setiap penilaian
// tercatat dengan TP & semesternya. smtArsip = semester lama yang sedang
// DILIHAT (hanya baca); null = semester aktif dari Setelan.
let smtArsip = null;
function smtLihat() {
  return smtArsip || { tp: sekolah.tahunPelajaran, semester: sekolah.semester };
}
// Semester aktif + 5 semester sebelumnya.
function daftarSemester() {
  const out = [{ tp: sekolah.tahunPelajaran, semester: sekolah.semester }];
  const m = /^(\d{4})\/(\d{4})$/.exec(sekolah.tahunPelajaran || '');
  if (!m) return out;
  let th = +m[1], smt = sekolah.semester;
  for (let i = 0; i < 5; i++) {
    if (smt === 'Genap') smt = 'Ganjil'; else { smt = 'Genap'; th--; }
    out.push({ tp: `${th}/${th + 1}`, semester: smt });
  }
  return out;
}
function pilihSemesterHTML(ulang) {
  const cur = smtLihat();
  return `<select class="input" style="font-size:13px" onchange="gantiSmtLihat(this.value,'${ulang}')">
    ${daftarSemester().map((x, i) => `<option value="${esc(x.tp)}|${esc(x.semester)}" ${
      x.tp === cur.tp && x.semester === cur.semester ? 'selected' : ''}>${esc(x.semester)} ${esc(x.tp)}${i ? ' (arsip)' : ' (aktif)'}</option>`).join('')}
  </select>`;
}
function bannerArsip(ulang) {
  if (!smtArsip) return '';
  return `<div class="hint" style="background:#f5eedf;border-radius:10px;padding:8px 10px;margin-top:8px;display:flex;gap:8px;align-items:center;justify-content:space-between">
    <span>${ico('eye', 13)} <b>Arsip ${esc(smtArsip.semester)} ${esc(smtArsip.tp)}</b> — hanya untuk dilihat &amp; diekspor.</span>
    <button class="btn-ghost" onclick="gantiSmtLihat('','${ulang}')">Kembali ke aktif</button></div>`;
}
function gantiSmtLihat(v, ulang) {
  const [tp, semester] = String(v).split('|');
  smtArsip = tp && !(tp === sekolah.tahunPelajaran && semester === sekolah.semester) ? { tp, semester } : null;
  // Data nilai dimuat ulang untuk semester yang dipilih.
  delete nilaiPage().dataset.loaded; nilaiPage().dataset.open = '';
  nilaiSemua = []; nilaiSemuaLoaded = false;
  ({ gnilai: renderGNilai, anilai: renderARekap, ajurnal: renderAJurnal, griwayat: renderGRiwayat })[ulang]?.();
}
function cegahArsip() {
  if (smtArsip) showToast('Semester arsip hanya untuk dilihat. Kembali ke semester aktif untuk mengubah.', false);
  return !!smtArsip;
}
// Rombel seorang siswa pada tanggal tertentu, ditelusuri mundur dari riwayat
// mutasinya — agar leger semester lama tetap benar setelah kenaikan kelas.
// null = belum masuk / sudah keluar pada tanggal itu.
function rombelPada(s, tgl) {
  if (!siswaAktif(s) && (!s.statusTgl || s.statusTgl <= tgl)) return null;
  let r = s.rombel;
  for (const h of [...(s.riwayat || [])].reverse()) {
    if (!h.tgl || h.tgl <= tgl) break;
    if (h.aksi === 'masuk') return null;
    if (h.dari) r = h.dari;
  }
  return r;
}
// Anggota rombel untuk nilai/leger: semester aktif = siswa aktif sekarang;
// arsip = siswa yang berada di rombel itu pada akhir semester tersebut.
function anggotaRombel(r) {
  if (!smtArsip) return siswaByRombel(r);
  const akhir = semesterBerjalan().akhir;
  return siswaList.filter(s => rombelPada(s, akhir) === r).sort(cmpNama);
}

function qNilaiAktif(...extra) {
  const { tp, semester } = smtLihat();
  return query(collection(fs, 'jm_nilai'), ...extra,
    where('tahunPelajaran', '==', tp), where('semester', '==', semester));
}
async function loadNilai(guruId) {
  const snap = await getDocs(qNilaiAktif(where('guruId', '==', guruId)));
  nilaiList = snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
async function jurnalByRange(start, end) {
  const snap = await getDocs(query(collection(fs, 'jm_jurnal'),
    where('tanggal', '>=', start), where('tanggal', '<=', end)));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
// Verifikasi bulanan: jm_verif/{guruId}_{YYYY-MM}. Selama ada, jurnal guru
// pada bulan itu terkunci (dijaga firestore.rules) — bukti akreditasi tetap utuh.
async function getVerif(guruId, ym) {
  const d = await getDoc(doc(fs, 'jm_verif', `${guruId}_${ym}`));
  return d.exists() ? d.data() : null;
}
function semesterBerjalan() {
  const { tp, semester } = smtLihat();
  return rentangSemester(tp, semester) || { mulai: '0000-01-01', akhir: '9999-12-31' };
}
function labelSemester() { const { tp, semester } = smtLihat(); return `Semester ${semester} ${tp}`; }
function teksTerlambat(j) {
  const h = hariTerlambat(j);
  return h ? `diisi terlambat ${h} hari` : '';
}

// Daftar rombel resmi — HANYA dari pengaturan (satu-satunya sumber kebenaran,
// agar rombel yang dihapus admin benar-benar hilang dari dropdown).
function rombelList() {
  return [...new Set(sekolah.rombel || [])].filter(Boolean).sort(cmpRombel);
}
// Rombel untuk halaman data siswa & rekap: sertakan juga rombel lama yang
// masih dipakai siswa, agar siswa "yatim" (rombelnya sudah dihapus) tetap terjangkau.
function rombelListSiswa() {
  const s = new Set([...rombelList(), ...siswaList.map(x => x.rombel)]);
  return [...s].filter(Boolean).sort(cmpRombel);
}
// Semua siswa yang tercatat pada satu rombel, termasuk yang sudah pindah/
// berhenti/lulus — dipakai halaman kelola data siswa milik admin.
function siswaByRombelSemua(r) {
  return siswaList.filter(s => s.rombel === r).sort(cmpNama);
}
// Siswa AKTIF saja: inilah yang muncul di absensi, input nilai, leger, dan
// formulir cetak. Siswa yang sudah keluar tetap tersimpan (jurnal & nilainya
// tidak ikut hilang), tapi berhenti muncul di daftar harian guru.
function siswaByRombel(r) {
  return siswaByRombelSemua(r).filter(siswaAktif);
}
function siswaAktifList() {
  return siswaList.filter(siswaAktif);
}
function siswaNonAktifList() {
  return siswaList.filter(s => !siswaAktif(s));
}

// ── PENULISAN DOKUMEN SISWA ──
// Satu-satunya pintu tulis ke jm_siswa. setDoc menimpa seluruh dokumen, jadi
// field yang tidak sedang diubah (status mutasi, riwayat) harus ikut disertakan
// agar tidak terhapus diam-diam saat admin hanya mengedit nama.
function siswaDocData(s) {
  return {
    nama: s.nama || '',
    rombel: s.rombel || '',
    nisn: s.nisn || '',
    status: statusSiswa(s),
    statusTgl: s.statusTgl || '',
    statusKet: s.statusKet || '',
    riwayat: (s.riwayat || []).slice(-30),
  };
}
// jejak: {aksi, dari, ke, ket} — dicatat ke riwayat mutasi siswa bila diisi.
async function tulisSiswa(id, patch, jejak) {
  const lama = siswaList.find(x => x.id === id) || {};
  const baru = { ...lama, ...patch };
  if (jejak) baru.riwayat = [...(lama.riwayat || []), { tgl: dk(), ...jejak }];
  await setDoc(doc(fs, 'jm_siswa', id), siswaDocData(baru));
}

// ── KELAS GABUNGAN (unit pengisian) ──
// Guru memilih "kelas" (mis. 7A+7B) sekali; laporan tetap per rombel.
function gabungAktif() {
  return sekolah.gabungRombel !== false;
}
// Kelas untuk form jurnal — hanya rombel resmi dari pengaturan.
function kelasList() {
  return kelasDariRombel(rombelList(), gabungAktif());
}
// Kelas untuk menu Nilai — ikut menyertakan rombel lama yang masih dipakai siswa.
function kelasListSiswa() {
  return kelasDariRombel(rombelListSiswa(), gabungAktif());
}
// Terjemahkan nilai dropdown menjadi kelas. Nilai lama (mis. "7A" saat
// penggabungan sudah aktif) tetap dikenali apa adanya agar jurnal/penilaian
// lama masih bisa dibuka dan diedit tanpa berubah cakupannya.
function kelasByKey(key, daftar) {
  if (!key) return null;
  const list = daftar || kelasListSiswa();
  return list.find(k => k.key === key)
    || { key, label: key, rombel: key.split('+').filter(Boolean) };
}
// Kelas yang mencakup satu dokumen jurnal/nilai (dipakai saat mengedit).
function kelasDoc(d) {
  const r = rombelDoc(d);
  return { key: labelKelas(r), label: labelKelas(r), rombel: r };
}
function siswaByKelas(kelas) {
  return (kelas?.rombel || []).flatMap(r => siswaByRombel(r));
}
// Pecah satu absen gabungan menjadi rekap per rombel, supaya laporan tetap
// terpisah walau pengisiannya sekali. Siswa yang sudah dihapus diabaikan.
function rekapPerRombel(absen, rombel) {
  const petaRombel = Object.fromEntries(siswaList.map(s => [s.id, s.rombel]));
  const hasil = Object.fromEntries((rombel || []).map(r => [r, { H: 0, S: 0, I: 0, A: 0 }]));
  for (const [sid, st] of Object.entries(absen || {})) {
    const r = hasil[petaRombel[sid]];
    if (r && r[st] !== undefined) r[st]++;
  }
  return hasil;
}
// Opsi <option> daftar kelas, menyertakan nilai terpilih yang tidak lagi ada
// di daftar (rombel lama / hasil penggabungan yang berubah).
function opsiKelas(daftar, terpilih) {
  const opts = [...daftar];
  if (terpilih && !opts.some(k => k.key === terpilih)) {
    opts.unshift({ key: terpilih, label: terpilih, rombel: terpilih.split('+') });
  }
  return opts.map(k =>
    `<option value="${esc(k.key)}" ${k.key === terpilih ? 'selected' : ''}>${esc(k.label)}</option>`).join('');
}
// Teks pendek untuk lingkaran avatar (38px): "7A+7B" → "7".
function ringkasKelas(d) {
  const r = rombelDoc(d);
  if (!r.length) return '?';
  if (r.length === 1) return r[0];
  const tk = [...new Set(r.map(tingkatOf))];
  return tk.length === 1 && tk[0] !== null ? String(tk[0]) : String(r.length) + ' rbl';
}

// ── LAZY-LOAD XLSX (hanya untuk upload/template/ekspor) ──
let _xlsxLoad = null;
function ensureXLSX() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (!_xlsxLoad) {
    _xlsxLoad = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
      s.onload = () => res(window.XLSX);
      s.onerror = () => { _xlsxLoad = null; rej(new Error('Gagal memuat library Excel')); };
      document.head.appendChild(s);
    });
  }
  return _xlsxLoad;
}
// PWA standalone iOS: XLSX.writeFile kadang gagal → fallback via data URL.
function xlsxDownload(wb, filename) {
  try {
    if (window.navigator.standalone) {
      const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
      const a = document.createElement('a');
      a.href = 'data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,' + wbout;
      a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
    } else {
      XLSX.writeFile(wb, filename);
    }
  } catch (e) { showToast('Gagal mengunduh file.', false); }
}

// ── LOGIN / SESSION ──
function setLoginRole(r) {
  loginRole = r;
  document.getElementById('tab-role-guru').classList.toggle('active', r === 'guru');
  document.getElementById('tab-role-admin').classList.toggle('active', r === 'admin');
  hideLoginErr();
}
function loginErr(msg) {
  const el = document.getElementById('login-err');
  el.textContent = msg; el.style.display = 'block';
}
function hideLoginErr() { document.getElementById('login-err').style.display = 'none'; }

// ── Sesi ──
// Login = Auth anonim + dokumen jm_sesi/{uid} berisi hash password. Firestore
// hanya menerima sesi bila hash-nya cocok dengan jm_akun (lihat firestore.rules),
// jadi peran admin tidak bisa dipalsukan dari browser.
function kunciAkun(role, username) { return role === 'admin' ? 'admin' : 'guru_' + username; }

async function tulisSesi(akun, pwHash) {
  if (!auth.currentUser) await signInAnonymously(auth);
  await setDoc(doc(fs, 'jm_sesi', auth.currentUser.uid), { akun, pwHash, at: Date.now() });
}

// Akun versi lama (hash password di jm_guru / jm_config/admin). Hanya bisa
// terbaca sebelum firestore.rules dipasang; dipakai sekali untuk memindahkan
// akun ke jm_akun. Setelah rules aktif, pembacaan ini ditolak → null.
async function akunLama(role, username, pwHash, password) {
  if (role === 'admin') {
    let adm = null;
    try { const d = await getDoc(doc(fs, 'jm_config', 'admin')); adm = d.exists() ? d.data() : null; }
    catch (e) { adm = null; } // ditolak rules: anggap instalasi baru (rules tetap menolak bila admin sudah ada)
    const ok = adm ? username === adm.username && pwHash === adm.pwHash
      : username === 'admin' && password === ADMIN_DEFAULT_PW;
    return ok ? { role: 'admin', username, pwHash } : null;
  }
  try {
    const snap = await getDocs(query(collection(fs, 'jm_guru'), where('username', '==', username)));
    const g = snap.docs.find(d => d.data().pwHash === pwHash);
    return g ? { role: 'guru', username, guruId: g.id, pwHash } : null;
  } catch (e) { return null; }
}

// Admin pertama kali masuk setelah pembaruan: pindahkan semua hash password
// guru ke jm_akun lalu hapus dari jm_guru (yang bisa dibaca semua guru).
async function migrasiAkunLama() {
  for (const g of guruList.filter(g => g.pwHash && g.username)) {
    const ref = doc(fs, 'jm_akun', kunciAkun('guru', g.username));
    if (!(await getDoc(ref)).exists())
      await setDoc(ref, { role: 'guru', username: g.username, guruId: g.id, pwHash: g.pwHash });
    await updateDoc(doc(fs, 'jm_guru', g.id), { pwHash: deleteField() });
    delete g.pwHash;
  }
  try { await deleteDoc(doc(fs, 'jm_config', 'admin')); } catch (e) { /* sudah tidak ada */ }
}

async function guruByUsername(username) {
  const snap = await getDocs(query(collection(fs, 'jm_guru'), where('username', '==', username)));
  return snap.docs.length ? { id: snap.docs[0].id, ...snap.docs[0].data() } : null;
}

// Sesi tersimpan valid → isi currentUser. Membaca data yang dijaga rules
// sekaligus menguji bahwa sesi masih diterima (password belum direset,
// akun belum dihapus).
async function pulihkanSesi(akun, pwHash) {
  if (akun === 'admin') {
    const a = await getAkun('admin');
    if (!a || a.pwHash !== pwHash) return false;
    currentUser = { role: 'admin' };
    return true;
  }
  const g = await guruByUsername(akun.replace(/^guru_/, ''));
  if (!g) return false;
  currentUser = { role: 'guru', ...g };
  return true;
}

async function doLogin() {
  const username = document.getElementById('l-user').value.trim().toLowerCase();
  const password = document.getElementById('l-pass').value;
  if (!username || !password) { loginErr('Username dan password wajib diisi.'); return; }
  showLoading('Memeriksa akun...');
  try {
    const pwHash = await hashPw(password);
    const key = kunciAkun(loginRole, username);
    // Rules aktif: sesi hanya diterima bila hash cocok. Rules belum dipasang:
    // sesi selalu diterima, jadi dicocokkan manual dengan jm_akun di bawah.
    let ditolak = false;
    try { await tulisSesi(key, pwHash); } catch (e) {
      if (String(e.code).startsWith('auth/')) throw e;
      ditolak = true;
    }
    let a;
    try { a = await getAkun(key); } catch (e) { a = undefined; } // undefined = tak boleh dibaca (rules aktif)
    let ok;
    if (a) ok = !ditolak && a.pwHash === pwHash && a.username === username;
    else if (a === undefined && !ditolak) ok = true;
    else {
      // Belum ada di jm_akun → coba akun format lama, lalu pindahkan.
      const lama = await akunLama(loginRole, username, pwHash, password);
      ok = false;
      if (lama) {
        try { await setDoc(doc(fs, 'jm_akun', key), lama); await tulisSesi(key, pwHash); ok = true; }
        catch (e) { console.error(e); }
      }
    }
    if (!ok || !(await pulihkanSesi(key, pwHash))) {
      try { await keluarSesi(); } catch (e) { /* abaikan */ }
      hideLoading();
      loginErr(loginRole === 'admin' ? 'Username atau password admin salah.' : 'Username atau password salah.');
      return;
    }
    document.getElementById('l-pass').value = '';
    hideLoginErr();
    await enterApp();
  } catch (e) {
    console.error(e);
    loginErr(String(e.code).startsWith('auth/')
      ? 'Login anonim Firebase belum aktif. Admin: aktifkan Authentication → Sign-in method → Anonymous.'
      : 'Terjadi kesalahan koneksi. Coba lagi.');
  }
  hideLoading();
}

async function keluarSesi() {
  if (auth.currentUser) {
    try { await deleteDoc(doc(fs, 'jm_sesi', auth.currentUser.uid)); } catch (e) { /* sesi sudah tidak ada */ }
    await signOut(auth);
  }
}

async function doLogout() {
  currentUser = null;
  smtArsip = null;
  delete nilaiPage().dataset.loaded;
  showScreen('login');
  try { await keluarSesi(); } catch (e) { console.error(e); }
}

async function enterApp() {
  await Promise.all([loadSekolah(), loadSiswa(), currentUser.role === 'admin' ? loadGuru() : Promise.resolve()]);
  if (currentUser.role === 'admin') {
    try { await migrasiAkunLama(); } catch (e) { console.error('Migrasi akun gagal', e); }
  }
  document.getElementById('login-school').textContent = sekolah.nama;
  if (currentUser.role === 'admin') {
    document.getElementById('a-header-sub').textContent =
      `${sekolah.nama} · TP ${sekolah.tahunPelajaran} · ${sekolah.semester}`;
    // Data nilai dimuat ulang tiap masuk, dan filter rekap dimulai bersih.
    nilaiSemua = []; nilaiSemuaLoaded = false;
    for (const k of ['tab', 'detail', 'nrombel', 'ym', 'rombel', 'mapel'])
      delete document.getElementById('page-a-rekap').dataset[k];
    showScreen('admin');
    aNav('home');
  } else {
    document.getElementById('g-header-sub').textContent =
      `${currentUser.nama} · TP ${sekolah.tahunPelajaran} ${sekolah.semester}`;
    showScreen('guru');
    initJurnalForm();
    // Bersihkan filter & cache nilai milik sesi sebelumnya.
    nilaiList = [];
    nilaiInputState = {}; nilaiDirty = false;
    for (const k of ['loaded', 'kelas', 'mapel', 'open', 'jenis']) delete nilaiPage().dataset[k];
    gNav('home');
  }
}

// ── NAVIGASI ──
// Menu bawah dibuat ringkas: beberapa halaman dikelompokkan di bawah satu
// tombol menu dan dipilih lewat sub-tab di atas halaman.
const SUBTAB = {
  guru: { jurnal: [['jurnal', 'Isi Jurnal'], ['riwayat', 'Riwayat'], ['rekap', 'Rekap Absensi']] },
  admin: {
    data: [['guru', 'Guru'], ['siswa', 'Siswa']],
    jurnal: [['jurnal', 'Monitor & Verifikasi'], ['rekap', 'Rekap Absensi']],
  },
};
function navTo(prefix, page, grupPaksa) {
  const screen = document.getElementById('screen-' + prefix);
  screen.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  screen.querySelector(`#page-${prefix === 'guru' ? 'g' : 'a'}-${page}`).classList.add('active');
  const grup = grupPaksa || Object.keys(SUBTAB[prefix]).find(k => SUBTAB[prefix][k].some(([p]) => p === page)) || page;
  screen.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.page === grup));
  const bar = document.getElementById(prefix === 'guru' ? 'g-subtab' : 'a-subtab');
  const tabs = grupPaksa ? null : SUBTAB[prefix][grup];
  bar.style.display = tabs ? '' : 'none';
  bar.innerHTML = (tabs || []).map(([p, label]) =>
    `<button class="btn-tab ${p === page ? 'active' : ''}" onclick="${prefix === 'guru' ? 'gNav' : 'aNav'}('${p}')">${label}</button>`).join('');
  window.scrollTo(0, 0);
}
function gNav(page) {
  navTo('guru', page);
  if (page === 'home') renderGHome();
  if (page === 'riwayat') renderGRiwayat();
  if (page === 'nilai') renderGNilai();
  if (page === 'rekap') renderGRekap();
  if (page === 'akun') renderGAkun();
}
function aNav(page) {
  // Rekap absensi & rekap nilai memakai halaman yang sama (page-a-rekap):
  // absensi masuk kelompok Jurnal, nilai jadi menu sendiri.
  if (page === 'rekap' || page === 'nilai') {
    const el = document.getElementById('page-a-rekap');
    el.dataset.tab = page === 'nilai' ? 'nilai' : 'absensi';
    // Guru bisa saja baru mengisi nilai: ambil ulang tiap kali menu dibuka.
    if (page === 'nilai') { nilaiSemuaLoaded = false; delete el.dataset.detail; }
    navTo('admin', 'rekap', page === 'nilai' ? 'nilai' : null);
    renderARekap();
    return;
  }
  navTo('admin', page);
  if (page === 'home') renderAHome();
  if (page === 'guru') renderAGuru();
  if (page === 'siswa') renderASiswa();
  if (page === 'jurnal') renderAJurnal();
  if (page === 'set') renderASet();
}

// ═══════════════════ GURU: BERANDA ═══════════════════
async function renderGHome() {
  const el = document.getElementById('page-g-home');
  el.innerHTML = `<div class="empty">Memuat...</div>`;
  let list = [];
  try { list = (await jurnalByTanggal(dk())).filter(j => j.guruId === currentUser.id); } catch (e) {}
  const mapelku = (currentUser.mapel && currentUser.mapel.length) ? currentUser.mapel.join(', ') : 'Semua mapel';
  el.innerHTML = `
    <div class="card card-sage">
      <div style="font-size:15px;font-weight:800">Assalamu'alaikum, ${esc(currentUser.nama)}</div>
      <div class="hint" style="margin-top:4px">${esc(fmtTanggal(dk()))} · ${esc(mapelku)}</div>
    </div>
    <div class="stat-grid">
      <div class="stat"><div class="num" style="color:var(--sage2)">${list.length}</div><div class="lbl">Jurnal hari ini</div></div>
      <div class="stat"><div class="num" style="color:var(--teal2)">${list.reduce((a, j) => a + (j.rekap?.H || 0), 0)}</div><div class="lbl">Siswa hadir tercatat</div></div>
    </div>
    <button class="btn btn-sage" style="width:100%;padding:14px;font-size:14px;margin-bottom:12px" onclick="gNav('jurnal')">${ico('pen',15)} Isi Jurnal Mengajar</button>
    <div class="card">
      <div class="section-title">${ico('book-open',15)} Jurnal Hari Ini</div>
      ${list.length ? list.map(j => jurnalItemHTML(j, false)).join('') : `<div class="empty">Belum ada jurnal hari ini.</div>`}
    </div>`;
}

function jurnalItemHTML(j, showGuru) {
  const r = j.rekap || {};
  const kbcBadge = (j.kbc || []).length ? ` · ${ico('heart', 11)} ${(j.kbc || []).length}` : '';
  const label = rombelDoc(j).join(' + ') || '?';
  return `
  <div class="item" style="cursor:pointer" onclick="lihatJurnal('${j.id}')">
    <div class="avatar">${esc(ringkasKelas(j))}</div>
    <div class="grow">
      <div class="t1">${esc(j.mapel)} — ${esc(j.materi)}</div>
      <div class="t2">${esc(label)} · ${showGuru ? esc(j.guruNama) + ' · ' : ''}${esc(fmtTanggal(j.tanggal))}${j.jamKe ? ' · Jam ke-' + esc(j.jamKe) : ''}${kbcBadge}${
        teksTerlambat(j) ? ` · <span style="color:#a86870;font-weight:800">${esc(teksTerlambat(j))}</span>` : ''}</div>
      <div class="t2">
        <span style="color:#5a9b86">H:${r.H ?? 0}</span> · <span style="color:#a8874d">S:${r.S ?? 0}</span> ·
        <span style="color:#5a8aaa">I:${r.I ?? 0}</span> · <span style="color:#a86870">A:${r.A ?? 0}</span>
      </div>
    </div>
    <span style="color:var(--muted)">${ico('chevron',16)}</span>
  </div>`;
}

// ═══════════════════ GURU: FORM JURNAL ═══════════════════
function initJurnalForm() {
  document.getElementById('j-tanggal').value = dk();
  isiOpsiKelasJurnal();
  const mList = (currentUser.mapel && currentUser.mapel.length) ? currentUser.mapel : sekolah.mapel;
  document.getElementById('j-mapel').innerHTML = `<option value="">— pilih mapel —</option>` +
    mList.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
  document.getElementById('j-metode').innerHTML =
    METODE_LIST.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
  document.getElementById('j-asesmen').innerHTML =
    ASESMEN_LIST.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
  renderKbcChips();
  renderAbsenList();
}

function renderKbcChips() {
  document.getElementById('j-kbc').innerHTML = KBC_VALUES.map(v =>
    `<div class="chip ${kbcState.has(v.key) ? 'on' : ''}" onclick="toggleKbc('${v.key}',this)">${v.label}</div>`
  ).join('');
}
function toggleKbc(key, el) {
  kbcState.has(key) ? kbcState.delete(key) : kbcState.add(key);
  el.classList.toggle('on', kbcState.has(key));
}

// Isi dropdown kelas pada form jurnal. `terpilih` dipakai saat mengedit jurnal
// lama yang cakupannya tidak lagi ada di daftar kelas sekarang.
function isiOpsiKelasJurnal(terpilih = '') {
  document.getElementById('j-rombel').innerHTML =
    `<option value="">— pilih kelas —</option>` + opsiKelas(kelasList(), terpilih);
  document.getElementById('j-rombel').value = terpilih;
}

// Kelas yang sedang dipilih di form jurnal.
function kelasJurnal() {
  return kelasByKey(document.getElementById('j-rombel').value, kelasList());
}

function renderAbsenList() {
  const kelas = kelasJurnal();
  const wrap = document.getElementById('absen-list');
  const counter = document.getElementById('absen-counter');
  const kosong = (msg) => { wrap.innerHTML = `<div class="empty">${msg}</div>`; counter.textContent = ''; absenState = {}; };
  if (!kelas) { kosong('Pilih kelas terlebih dahulu.'); return; }
  const siswa = siswaByKelas(kelas);
  if (!siswa.length) {
    kosong(`Belum ada data siswa untuk ${esc(kelas.label)}.<br>Hubungi admin untuk mengunggah data siswa.`);
    return;
  }
  // Pertahankan status yang sudah dipilih; siswa baru default Hadir.
  const prev = absenState; absenState = {};
  for (const s of siswa) absenState[s.id] = prev[s.id] || 'H';
  const gabungan = kelas.rombel.length > 1;
  counter.textContent = gabungan
    ? `${siswa.length} siswa · ${kelas.rombel.map(r => `${r}: ${siswaByRombel(r).length}`).join(' · ')}`
    : `${siswa.length} siswa`;
  // Daftar tetap dikelompokkan per rombel walau diisi sekali, agar guru
  // gampang mencari nama dan rekapnya jelas terpisah.
  let no = 0;
  wrap.innerHTML = kelas.rombel.map(r => {
    const anggota = siswaByRombel(r);
    if (!anggota.length) return gabungan
      ? `<div class="grup-rombel">${esc(r)} <span class="hint">— belum ada siswa</span></div>` : '';
    return (gabungan ? `<div class="grup-rombel">${esc(r)} <span class="hint">${anggota.length} siswa</span></div>` : '')
      + anggota.map(s => {
        no++;
        return `
        <div class="absen-row">
          <div style="width:22px;text-align:right;font-size:12px;font-weight:800;color:var(--muted)">${no}</div>
          <div class="absen-nama">${esc(s.nama)}<div class="absen-nisn">NISN ${esc(s.nisn || '-')}</div></div>
          <div class="absen-btns" id="ab-${s.id}">${absenBtnsHTML(s.id)}</div>
        </div>`;
      }).join('');
  }).join('');
}
function absenBtnsHTML(sid) {
  return ABSEN_STATUS.map(st => {
    const on = absenState[sid] === st.key;
    return `<button class="st-btn" onclick="setAbsen('${sid}','${st.key}')" title="${st.label}"
      style="${on ? `background:${st.color};border-color:${st.color};color:#fff` : ''}">${st.key}</button>`;
  }).join('');
}
function setAbsen(sid, st) {
  absenState[sid] = st;
  document.getElementById('ab-' + sid).innerHTML = absenBtnsHTML(sid);
}
function setSemuaAbsen(st) {
  for (const sid of Object.keys(absenState)) { absenState[sid] = st; document.getElementById('ab-' + sid).innerHTML = absenBtnsHTML(sid); }
  showToast('Semua siswa ditandai ' + ABSEN_MAP[st].label + '.');
}

async function simpanJurnal() {
  const tanggal = document.getElementById('j-tanggal').value;
  const kelas = kelasJurnal();
  const mapel = document.getElementById('j-mapel').value;
  const materi = document.getElementById('j-materi').value.trim();
  if (!tanggal || !kelas || !mapel || !materi) { showToast('Tanggal, kelas, mapel, dan materi wajib diisi.', false); return; }
  if (!Object.keys(absenState).length) { showToast('Tidak ada siswa pada kelas ini — absensi kosong.', false); return; }
  try {
    for (const ym of new Set([tanggal.slice(0, 7), editJurnalTgl.slice(0, 7)].filter(Boolean))) {
      if (await getVerif(currentUser.id, ym)) {
        showToast(`Jurnal ${namaBulan(ym)} sudah diverifikasi dan terkunci. Hubungi admin bila perlu koreksi.`, false);
        return;
      }
    }
  } catch (e) { console.error(e); showToast('Gagal memeriksa status verifikasi. Periksa koneksi.', false); return; }
  const now = Date.now();
  const data = {
    guruId: currentUser.id,
    guruNama: currentUser.nama,
    tanggal, mapel, materi,
    // rombel = label pengisian (mis. "7A+7B"); rombelGabung = rombel yang
    // benar-benar tercakup, dipakai semua laporan untuk memisah per rombel.
    rombel: kelas.label,
    rombelGabung: [...kelas.rombel],
    jamKe: document.getElementById('j-jamke').value.trim(),
    tujuan: document.getElementById('j-tujuan').value.trim(),
    kegiatan: document.getElementById('j-kegiatan').value.trim(),
    metode: document.getElementById('j-metode').value,
    asesmen: document.getElementById('j-asesmen').value,
    tindakLanjut: document.getElementById('j-tindak').value.trim(),
    kbc: [...kbcState],
    kbcCatatan: document.getElementById('j-kbc-catatan').value.trim(),
    refleksi: document.getElementById('j-refleksi').value.trim(),
    absen: { ...absenState },
    rekap: hitungRekap(absenState),
    // Rekap per rombel disimpan agar laporan (mis. PDF) tetap bisa dipecah
    // walau siswanya kelak pindah rombel atau dihapus.
    rekapRombel: rekapPerRombel(absenState, kelas.rombel),
    updatedAt: now,
  };
  showLoading('Menyimpan jurnal...');
  try {
    const id = editJurnalId || uid();
    if (!editJurnalId) data.createdAt = now;
    else {
      const old = await getDoc(doc(fs, 'jm_jurnal', id));
      data.createdAt = old.exists() ? (old.data().createdAt || now) : now;
    }
    await setDoc(doc(fs, 'jm_jurnal', id), data);
    hideLoading();
    showToast(editJurnalId ? 'Jurnal berhasil diperbarui!' : 'Jurnal berhasil disimpan!');
    resetJurnalForm();
    gNav('riwayat');
  } catch (e) { console.error(e); hideLoading(); showToast('Gagal menyimpan jurnal.', false); }
}

function resetJurnalForm() {
  editJurnalId = null; editJurnalTgl = '';
  document.getElementById('g-jurnal-form-title').innerHTML = ico('pen') + ' Isi Jurnal Mengajar';
  document.getElementById('j-batal').style.display = 'none';
  document.getElementById('j-tanggal').value = dk();
  document.getElementById('j-jamke').value = '';
  isiOpsiKelasJurnal();
  document.getElementById('j-mapel').value = '';
  for (const id of ['j-materi', 'j-tujuan', 'j-kegiatan', 'j-tindak', 'j-kbc-catatan', 'j-refleksi'])
    document.getElementById(id).value = '';
  document.getElementById('j-metode').selectedIndex = 0;
  document.getElementById('j-asesmen').selectedIndex = 0;
  kbcState = new Set(); renderKbcChips();
  absenState = {}; renderAbsenList();
}

async function editJurnal(id) {
  showLoading('Memuat jurnal...');
  try {
    const d = await getDoc(doc(fs, 'jm_jurnal', id));
    if (!d.exists()) { hideLoading(); showToast('Jurnal tidak ditemukan.', false); return; }
    const j = d.data();
    if (await getVerif(j.guruId, (j.tanggal || '').slice(0, 7))) {
      hideLoading(); showToast('Jurnal bulan ini sudah diverifikasi dan terkunci.', false); return;
    }
    editJurnalId = id; editJurnalTgl = j.tanggal || '';
    document.getElementById('g-jurnal-form-title').innerHTML = ico('pencil') + ' Edit Jurnal Mengajar';
    document.getElementById('j-batal').style.display = 'block';
    document.getElementById('j-tanggal').value = j.tanggal;
    document.getElementById('j-jamke').value = j.jamKe || '';
    // Jurnal lama (sebelum penggabungan) tetap dibuka dengan cakupan aslinya.
    isiOpsiKelasJurnal(kelasDoc(j).key);
    document.getElementById('j-mapel').value = j.mapel;
    document.getElementById('j-materi').value = j.materi || '';
    document.getElementById('j-tujuan').value = j.tujuan || '';
    document.getElementById('j-kegiatan').value = j.kegiatan || '';
    document.getElementById('j-metode').value = j.metode || METODE_LIST[0];
    document.getElementById('j-asesmen').value = j.asesmen || ASESMEN_LIST[0];
    document.getElementById('j-tindak').value = j.tindakLanjut || '';
    document.getElementById('j-kbc-catatan').value = j.kbcCatatan || '';
    document.getElementById('j-refleksi').value = j.refleksi || '';
    kbcState = new Set(j.kbc || []); renderKbcChips();
    absenState = { ...(j.absen || {}) };
    renderAbsenList();
    closeModal('modal-jurnal');
    gNav('jurnal');
  } catch (e) { console.error(e); showToast('Gagal memuat jurnal.', false); }
  hideLoading();
}

// ═══════════════════ GURU: RIWAYAT ═══════════════════
async function renderGRiwayat() {
  const el = document.getElementById('page-g-riwayat');
  const bulan = el.dataset.bulan || dk().slice(0, 7);
  el.innerHTML = `
    <div class="card">
      <div class="section-title" style="justify-content:space-between">
        <span>${ico('book',15)} Riwayat Jurnal</span>
        <span style="display:flex;gap:6px;flex-wrap:wrap">
          <button class="btn-ghost" onclick="exportPdfRiwayat()">${ico('download',13)} PDF sebulan</button>
          <button class="btn-ghost" onclick="exportSemuaRiwayat('pdf','semester')">${ico('download',13)} PDF semester</button>
          <button class="btn-ghost" onclick="exportSemuaRiwayat('pdf')">${ico('download',13)} PDF semua</button>
          <button class="btn-ghost" onclick="exportSemuaRiwayat('xlsx')">${ico('download',13)} Excel semua</button>
        </span>
      </div>
      <div class="filter-row">
        <input id="riw-bulan" class="input" type="month" value="${bulan}" onchange="gRiwayatBulan(this.value)"/>
      </div>
      <div class="hint" style="margin-bottom:8px"><b>PDF sebulan</b> menghasilkan laporan jurnal bulan terpilih; <b>PDF semester</b> memuat ${esc(labelSemester())} (untuk berkas akreditasi); <b>PDF/Excel semua</b> memuat seluruh jurnal yang pernah Anda catat. PDF lengkap dengan kop madrasah dan kolom tanda tangan, siap dicetak.</div>
      <div id="riw-verif"></div>
      <div id="riw-list"><div class="empty">Memuat...</div></div>
    </div>`;
  try {
    const [all, verif] = await Promise.all([jurnalByGuru(currentUser.id), getVerif(currentUser.id, bulan)]);
    if (verif) document.getElementById('riw-verif').innerHTML =
      `<div class="hint" style="margin-bottom:8px;color:#5a9b86;font-weight:800">${ico('check', 13)} Jurnal ${esc(namaBulan(bulan))} sudah diverifikasi (${esc(fmtTanggal(dk(new Date(verif.at))))}) dan terkunci.</div>`;
    const list = all.filter(j => (j.tanggal || '').startsWith(bulan))
      .sort((a, b) => b.tanggal.localeCompare(a.tanggal) || (b.createdAt || 0) - (a.createdAt || 0));
    document.getElementById('riw-list').innerHTML = list.length
      ? list.map(j => jurnalItemHTML(j, false)).join('')
      : `<div class="empty">Belum ada jurnal pada bulan ini.</div>`;
  } catch (e) {
    console.error(e);
    document.getElementById('riw-list').innerHTML = `<div class="empty">Gagal memuat data.</div>`;
  }
}
function gRiwayatBulan(v) {
  document.getElementById('page-g-riwayat').dataset.bulan = v;
  renderGRiwayat();
}

// ═══════════════════ DETAIL JURNAL (guru & admin) ═══════════════════
async function lihatJurnal(id) {
  showLoading('Memuat detail...');
  try {
    const d = await getDoc(doc(fs, 'jm_jurnal', id));
    if (!d.exists()) { hideLoading(); showToast('Jurnal tidak ditemukan.', false); return; }
    const j = d.data();
    const kbcHTML = (j.kbc || []).length
      ? (j.kbc || []).map(k => { const v = KBC_VALUES.find(x => x.key === k); return v ? `<span class="badge" style="background:var(--sage3);color:var(--sage2);margin:2px 3px 0 0">${v.label}</span>` : ''; }).join('')
      : '<span class="hint">—</span>';
    const rombel = rombelDoc(j);
    const petaSiswa = Object.fromEntries(siswaList.map(s => [s.id, s]));
    // Kelompokkan absensi per rombel; siswa yang sudah dihapus/pindah masuk
    // kelompok "lainnya" agar tidak hilang dari tampilan.
    const grupAbsen = new Map(rombel.map(x => [x, []]));
    for (const [sid, st] of Object.entries(j.absen || {})) {
      const s = petaSiswa[sid];
      const key = s && grupAbsen.has(s.rombel) ? s.rombel : '';
      if (!grupAbsen.has(key)) grupAbsen.set(key, []);
      grupAbsen.get(key).push({ nama: s?.nama || '(siswa terhapus)', st });
    }
    for (const arr of grupAbsen.values()) arr.sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
    const rekapR = j.rekapRombel || rekapPerRombel(j.absen, rombel);
    const r = j.rekap || hitungRekap(j.absen);
    const rekapTeks = (x) => `H:${x?.H ?? 0} S:${x?.S ?? 0} I:${x?.I ?? 0} A:${x?.A ?? 0}`;
    const row = (l, v) => v ? `<div style="margin-bottom:8px"><div style="font-size:11px;font-weight:800;color:var(--muted);text-transform:uppercase">${l}</div><div style="font-size:13.5px;font-weight:600;line-height:1.5">${esc(v)}</div></div>` : '';
    const verif = await getVerif(j.guruId, (j.tanggal || '').slice(0, 7));
    const canEdit = currentUser.role === 'guru' && j.guruId === currentUser.id && !verif;
    const canDel = canEdit || currentUser.role === 'admin';
    const diisi = j.createdAt ? fmtTanggal(dk(new Date(j.createdAt))) + (teksTerlambat(j) ? ` (${teksTerlambat(j)})` : '') : '';
    document.getElementById('mj-body').innerHTML = `
      ${row('Guru', j.guruNama)}
      ${row('Tanggal', fmtTanggal(j.tanggal) + (j.jamKe ? ' · Jam ke-' + j.jamKe : ''))}
      ${row('Rombel / Mapel', (rombel.join(' + ') || '-') + ' — ' + j.mapel)}
      ${row('Materi', j.materi)}
      ${row('Tujuan Pembelajaran', j.tujuan)}
      ${row('Kegiatan', j.kegiatan)}
      ${row('Metode / Asesmen', [j.metode, j.asesmen].filter(Boolean).join(' · '))}
      ${row('Tindak Lanjut Asesmen', j.tindakLanjut)}
      <div style="margin-bottom:8px"><div style="font-size:11px;font-weight:800;color:var(--muted);text-transform:uppercase">Nilai Cinta (KBC)</div>${kbcHTML}</div>
      ${row('Wujud Penerapan KBC', j.kbcCatatan)}
      ${row('Refleksi / Catatan', j.refleksi)}
      ${row('Diisi pada', diisi)}
      ${verif ? `<div class="hint" style="margin-bottom:8px;color:#5a9b86;font-weight:800">${ico('check', 13)} Terverifikasi ${esc(fmtTanggal(dk(new Date(verif.at))))} — jurnal bulan ini terkunci.</div>` : ''}
      <div style="margin:10px 0 6px;font-size:11px;font-weight:800;color:var(--muted);text-transform:uppercase">
        Absensi — ${rekapTeks(r)} (${Object.keys(j.absen || {}).length} siswa)</div>
      ${rombel.length > 1 ? `<div class="hint" style="margin-bottom:6px">Diisi sekali untuk ${esc(rombel.join(' + '))}, rekapnya tetap terpisah:
        ${rombel.map(x => `<b>${esc(x)}</b> ${esc(rekapTeks(rekapR[x]))}`).join(' · ')}</div>` : ''}
      <div style="max-height:220px;overflow-y:auto;border:1px solid var(--border);border-radius:12px;padding:4px 12px">
        ${[...grupAbsen.entries()].filter(([, rows]) => rows.length).map(([grup, rows]) => (
          (rombel.length > 1 || !grup ? `<div class="grup-rombel">${esc(grup || 'Siswa lain / sudah pindah')}</div>` : '')
          + rows.map(a => { const m = ABSEN_MAP[a.st] || {}; return `
          <div style="display:flex;justify-content:space-between;padding:5px 0;border-bottom:1px solid var(--bg2);font-size:12.5px;font-weight:600">
            <span>${esc(a.nama)}</span>
            <span class="badge" style="background:${m.bg};color:${m.color}">${m.label || a.st}</span>
          </div>`; }).join('')
        )).join('')}
      </div>
      <div style="display:flex;gap:8px;margin-top:14px">
        ${canEdit ? `<button class="btn btn-teal" style="flex:1" onclick="editJurnal('${id}')">${ico('pencil',14)} Edit</button>` : ''}
        ${canDel ? `<button class="btn btn-rose" style="flex:1" onclick="hapusJurnal('${id}')">${ico('trash',14)} Hapus</button>` : ''}
      </div>`;
    openModal('modal-jurnal');
  } catch (e) { console.error(e); showToast('Gagal memuat detail.', false); }
  hideLoading();
}

function hapusJurnal(id) {
  confirmAction('Hapus Jurnal', 'Jurnal beserta absensinya akan dihapus permanen. Lanjutkan?', async () => {
    showLoading('Menghapus...');
    try {
      await deleteDoc(doc(fs, 'jm_jurnal', id));
      closeModal('modal-jurnal');
      showToast('Jurnal dihapus.');
      if (currentUser.role === 'guru') renderGRiwayat(); else renderAJurnal();
    } catch (e) { showToast('Gagal menghapus.', false); }
    hideLoading();
  });
}

// ═══════════════════ GURU: REKAP & AKUN ═══════════════════
// ═══════════════════ GURU: NILAI ═══════════════════
// Alat bantu penyiapan nilai untuk diinput ke RDM — bukan pengganti rapor.
// Satu dokumen jm_nilai = satu kolom penilaian di RDM. Guru membuat kolom
// (mis. "Lingkup 1 — Bilangan Bulat"), mengisi nilai seluruh siswa, lalu
// menyalin per kolom atau mengekspor Excel dengan urutan siswa yang sudah
// disamakan dengan template RDM.

function nilaiPage() { return document.getElementById('page-g-nilai'); }

function nilaiCtx() {
  const el = nilaiPage();
  const kelas = kelasByKey(el.dataset.kelas || '', kelasListSiswa());
  return { kelas, mapel: el.dataset.mapel || '', open: el.dataset.open || '' };
}

// Kelas satu rombel saja — dipakai saat laporan (leger/ekspor/salin) harus
// dipecah walau pengisiannya gabungan.
function kelasSatu(r) {
  return { key: r, label: r, rombel: [r] };
}

// Siswa satu kelas, dikelompokkan per rombel lalu diurutkan sesuai pengaturan
// (urutan template RDM berlaku di dalam masing-masing rombel).
function siswaKelasUrut(kelas) {
  return (kelas?.rombel || []).flatMap(r => urutkanSiswa(anggotaRombel(r), sekolah.urutSiswa));
}

// Kolom penilaian yang mencakup kelas terpilih, pada TP & semester berjalan.
// Satu kolom kelas gabungan (7A+7B) muncul juga saat leger dipecah per rombel.
function kolomNilai(kelas, mapel, sumber = nilaiList) {
  const rombel = kelas?.rombel || [];
  return sumber
    .filter(n => n.mapel === mapel && rombel.some(r => docPunyaRombel(n, r))
      && n.tahunPelajaran === smtLihat().tp && n.semester === smtLihat().semester)
    .sort((a, b) => (a.urut || 0) - (b.urut || 0) || String(a.nama).localeCompare(String(b.nama), 'id'));
}

// Batas tuntas KKTP berlaku per mapel — Matematika dan Akidah Akhlak wajar
// berbeda. Mapel yang tidak diatur khusus mengikuti default madrasah.
function kktpUntuk(mapel) {
  return num(sekolah.kktpMapel?.[mapel]) ?? num(sekolah.kktpMin) ?? 70;
}

function bobotNilai() {
  const b = { ...DEFAULT_SEKOLAH.bobot, ...(sekolah.bobot || {}) };
  return { formatif: num(b.formatif) ?? 0, sumatif: num(b.sumatif) ?? 0, sas: num(b.sas) ?? 0 };
}

// NA memakai bobot dari Setelan. Komponen yang belum ada nilainya diabaikan
// dan bobotnya dinormalkan ulang, agar NA tetap wajar di tengah semester.
function hitungNA(rf, rs, sas) {
  const b = bobotNilai();
  const bagian = [[rf, b.formatif], [rs, b.sumatif], [sas, b.sas]].filter(([v, w]) => v !== null && w > 0);
  const total = bagian.reduce((a, [, w]) => a + w, 0);
  if (!total) return null;
  return bagian.reduce((a, [v, w]) => a + v * w, 0) / total;
}

// sumber: nilaiList (guru) atau nilaiAktif() (admin, lintas guru).
function hitungLeger(kelas, mapel, sumber = nilaiList) {
  const kolom = kolomNilai(kelas, mapel, sumber);
  const grup = { formatif: [], sumatif: [], sas: [] };
  for (const k of kolom) if (grup[k.jenis]) grup[k.jenis].push(k);
  const siswa = siswaKelasUrut(kelas);
  const kktpMin = kktpUntuk(mapel);
  const baris = siswa.map(s => {
    const val = k => num(k.nilai?.[s.id]);
    const rf = rata(grup.formatif.map(val));
    const rs = rata(grup.sumatif.map(val));
    const sas = grup.sas.length ? val(grup.sas[0]) : null;
    const na = hitungNA(rf, rs, sas);
    // Deskripsi bersumber dari sumatif lingkup materi (itu yang masuk rapor);
    // selama sumatif belum ada, formatif dipakai agar guru tetap punya bahan.
    const sumber = grup.sumatif.length ? grup.sumatif : grup.formatif;
    return {
      s, rf, rs, sas, na,
      // Predikat mengikuti NA yang dibulatkan — angka itulah yang dilaporkan
      // ke RDM, sehingga angka dan predikat yang dilihat guru selalu sejalan.
      predikat: kktpDari(bulat(na), kktpMin),
      deskripsi: deskripsiCapaian(sumber.map(k => ({ nama: k.nama, nilai: val(k) })), kktpMin),
    };
  });
  return { kolom, grup, siswa, baris, kktpMin };
}

async function renderGNilai() {
  const el = nilaiPage();
  if (!el.dataset.loaded) {
    el.innerHTML = `<div class="empty">Memuat...</div>`;
    try {
      await loadNilai(currentUser.id);
      el.dataset.loaded = '1';
    } catch (e) {
      console.error(e);
      el.innerHTML = `<div class="empty">Gagal memuat data nilai. Periksa koneksi.</div>`;
      return;
    }
  }
  if (nilaiCtx().open) renderNilaiInput(); else renderNilaiIndex();
}

function nilaiFilter(key, val) {
  const el = nilaiPage();
  el.dataset[key] = val;
  el.dataset.open = '';
  renderGNilai();
}

// Halaman Nilai guru dibuat ringkas: pilih kelas & mapel, lalu dua tab —
// "Penilaian" (daftar kolom, satu baris per penilaian) dan "Leger & Ekspor".
function renderNilaiIndex() {
  const el = nilaiPage();
  const { kelas, mapel } = nilaiCtx();
  const view = el.dataset.view || 'penilaian';
  const mapelOpts = currentUser.mapel?.length ? currentUser.mapel : sekolah.mapel;
  const siap = kelas && mapel;
  const jml = siap ? kolomNilai(kelas, mapel).length : 0;
  el.innerHTML = `
    <div class="card card-sage" style="padding-bottom:12px">
      <div class="filter-row" style="margin-bottom:${siap ? 10 : 0}px">
        <select class="input" onchange="nilaiFilter('kelas',this.value)">
          <option value="">— pilih kelas —</option>
          ${opsiKelas(kelasListSiswa(), kelas?.key || '')}
        </select>
        <select class="input" onchange="nilaiFilter('mapel',this.value)">
          <option value="">— pilih mapel —</option>
          ${mapelOpts.map(m => `<option value="${esc(m)}" ${m === mapel ? 'selected' : ''}>${esc(m)}</option>`).join('')}
        </select>
      </div>
      ${siap ? `<div class="tabbar">
        <button class="btn-tab ${view === 'penilaian' ? 'active' : ''}" onclick="nilaiView('penilaian')">${ico('clipboard', 14)} Penilaian (${jml})</button>
        <button class="btn-tab ${view === 'leger' ? 'active' : ''}" onclick="nilaiView('leger')">${ico('chart', 14)} Leger &amp; Ekspor</button>
      </div>` : `<div class="hint" style="margin-top:8px">Alat bantu menyiapkan nilai sebelum diinput ke <b>RDM</b> —
        ${esc(labelSemester())}. Pilih kelas dan mapel untuk mulai.</div>`}
      <div style="margin-top:10px">${pilihSemesterHTML('gnilai')}</div>
      ${bannerArsip('gnilai')}
    </div>
    ${siap ? (view === 'leger' ? blokLeger(kelas, mapel) : blokDaftarPenilaian(kelas, mapel)) : ''}`;
}
function nilaiView(v) { nilaiPage().dataset.view = v; renderNilaiIndex(); }
function nilaiLegerRombel(r) { nilaiPage().dataset.lrombel = r; renderNilaiIndex(); }

// Penilaian lama (sebelum kelas digabung) tercatat terpisah per rombel dengan
// nama & jenis sama. Kelompokkan agar bisa digabung jadi satu kolom.
function penilaianKembar(kelas, mapel) {
  const peta = new Map();
  for (const k of kolomNilai(kelas, mapel)) {
    if (rombelDoc(k).length >= kelas.rombel.length) continue;
    const kunci = `${k.jenis}|${String(k.nama).trim().toLowerCase()}`;
    if (!peta.has(kunci)) peta.set(kunci, []);
    peta.get(kunci).push(k);
  }
  return [...peta.values()].filter(g => g.length > 1);
}

function gabungkanPenilaian() {
  if (cegahArsip()) return;
  const { kelas, mapel } = nilaiCtx();
  const grup = penilaianKembar(kelas, mapel);
  if (!grup.length) return;
  confirmAction('Gabungkan Penilaian',
    `${grup.length} penilaian tercatat terpisah per rombel (${grup.map(g => `<b>${esc(g[0].nama)}</b>`).join(', ')}).
     Gabungkan menjadi satu kolom untuk ${esc(kelas.label)}? Semua nilai siswa tetap utuh.`, async () => {
    showLoading('Menggabungkan...');
    try {
      for (const g of grup) {
        const [utama, ...lain] = g;
        const rombel = [...new Set(g.flatMap(rombelDoc))].sort(cmpRombel);
        const data = { ...utama, rombel: rombel.length === kelas.rombel.length ? kelas.label : rombel.join('+'),
          rombelGabung: rombel, nilai: Object.assign({}, ...g.map(k => k.nilai || {})), updatedAt: Date.now() };
        delete data.id;
        await setDoc(doc(fs, 'jm_nilai', utama.id), data);
        for (const k of lain) await deleteDoc(doc(fs, 'jm_nilai', k.id));
        nilaiList = nilaiList.filter(x => !lain.some(k => k.id === x.id)).map(x => x.id === utama.id ? { id: x.id, ...data } : x);
      }
      showToast('Penilaian digabungkan.');
    } catch (e) { console.error(e); showToast('Gagal menggabungkan.', false); }
    hideLoading();
    renderNilaiIndex();
  });
}

function blokDaftarPenilaian(kelas, mapel) {
  const { grup, siswa } = hitungLeger(kelas, mapel);
  if (!siswa.length) {
    return `<div class="card"><div class="empty">Belum ada data siswa untuk ${esc(kelas.label)}.<br>Hubungi admin untuk mengunggah data siswa.</div></div>`;
  }
  const gabungan = kelas.rombel.length > 1;
  const kembar = penilaianKembar(kelas, mapel);
  const kode = { formatif: 'F', sumatif: 'SLM', sas: 'SAS' };
  // Urut: Formatif → Sumatif LM → SAS, sama dengan urutan kolom di RDM.
  const urut = NILAI_JENIS.flatMap(j => grup[j.key] || []);
  return `
    <div class="card">
      ${smtArsip ? '' : `<button class="btn btn-sage" style="width:100%;margin-bottom:${urut.length ? 10 : 0}px" onclick="bukaNilai('baru')">${ico('plus', 15)} Penilaian Baru</button>`}
      ${kembar.length && !smtArsip ? `<div class="hint" style="background:#f5eedf;border-radius:10px;padding:8px 10px;margin-bottom:10px;display:flex;gap:8px;align-items:center;justify-content:space-between">
        <span>${kembar.length} penilaian lama tercatat terpisah per rombel.</span>
        <button class="btn-ghost" onclick="gabungkanPenilaian()">Gabungkan</button></div>` : ''}
      ${urut.map(k => {
        const terisi = siswa.filter(s => num(k.nilai?.[s.id]) !== null).length;
        const lengkap = terisi === siswa.length;
        const cakupan = rombelDoc(k);
        const sebagian = gabungan && cakupan.length < kelas.rombel.length;
        // Template RDM per rombel → tombol salin per rombel walau diisi sekali.
        const salin = (gabungan ? cakupan : [null]).map(r =>
          `<button class="btn-ghost" style="padding:4px 8px" title="Salin kolom${r ? ' ' + esc(r) : ''} untuk ditempel ke RDM"
            onclick="event.stopPropagation();salinKolom('${k.id}'${r ? `,'${escArg(r)}'` : ''})">${ico('copy', 12)}${r ? ' ' + esc(r) : ''}</button>`).join('');
        return `<div class="item" style="cursor:pointer;gap:8px" onclick="bukaNilai('${k.id}')">
          <span class="badge-mini" style="min-width:34px;text-align:center">${kode[k.jenis] || '?'}</span>
          <div class="grow" style="min-width:0">
            <div class="t1">${esc(k.nama)}</div>
            <div class="t2" style="color:${lengkap ? '#5a9b86' : ''}">${terisi}/${siswa.length} terisi${sebagian ? ` · hanya ${esc(cakupan.join(' + '))}` : ''}</div>
          </div>
          <span style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end">${salin}</span>
          ${smtArsip ? '' : `<button class="btn-icon" title="Hapus penilaian" onclick="event.stopPropagation();hapusNilai('${k.id}')">${ico('trash', 16)}</button>`}
        </div>`;
      }).join('') || `<div class="empty" style="padding:14px 0 4px">${smtArsip ? 'Tidak ada penilaian pada semester ini.' : 'Belum ada penilaian. Ketuk <b>Penilaian Baru</b> untuk mulai.'}</div>`}
      ${urut.length ? `<div class="hint" style="margin-top:8px">Ketuk penilaian untuk mengisi/mengubah nilai. F = Formatif, SLM = Sumatif Lingkup Materi, SAS = Sumatif Akhir Semester.</div>` : ''}
    </div>`;
}
function blokLeger(kelas, mapel) {
  const { kolom, baris } = hitungLeger(kelas, mapel);
  if (!baris.length) return '';
  if (!kolom.length) {
    return `<div class="card"><div class="empty">Belum ada penilaian. Tambahkan di tab <b>Penilaian</b>.</div></div>`;
  }
  const b = bobotNilai();
  const gabungan = kelas.rombel.length > 1;
  const el = nilaiPage();
  const rombel = kelas.rombel.includes(el.dataset.lrombel) ? el.dataset.lrombel : kelas.rombel[0];
  return `
    <div class="card">
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">
        <button class="btn-ghost" onclick="exportNilai()">${ico('download', 13)} Ekspor Excel</button>
        <button class="btn-ghost" onclick="exportPdfNilai()">${ico('printer', 13)} PDF bertanda tangan</button>
      </div>
      <div class="hint" style="margin-bottom:8px">
        NA = ${b.formatif}% F + ${b.sumatif}% SLM + ${b.sas}% SAS · KKTP <b>${kktpUntuk(mapel)}</b>
        (diatur admin). Komponen yang belum dinilai tidak ikut dihitung.
      </div>
      ${gabungan ? `<div class="tabbar" style="margin-bottom:10px">${kelas.rombel.map(r =>
        `<button class="btn-tab ${r === rombel ? 'active' : ''}" onclick="nilaiLegerRombel('${escArg(r)}')">${esc(r)}</button>`).join('')}</div>` : ''}
      ${tabelLeger(rombel, mapel, false)}
    </div>`;
}
function tabelLeger(rombel, mapel, tampilJudul) {
  const { baris } = hitungLeger(kelasSatu(rombel), mapel);
  const angka = v => (v === null ? '–' : bulat(v));
  if (!baris.length) {
    return tampilJudul
      ? `<div class="grup-rombel">${esc(rombel)}</div><div class="empty">Belum ada siswa.</div>` : '';
  }
  return `
    ${tampilJudul ? `<div class="grup-rombel">${esc(rombel)} <span class="hint">${baris.length} siswa</span></div>` : ''}
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px">
      <button class="btn-ghost" onclick="salinKolom('na','${escArg(rombel)}')">${ico('copy', 13)} Salin kolom NA${tampilJudul ? ' ' + esc(rombel) : ''}</button>
      <button class="btn-ghost" onclick="salinKolom('deskripsi','${escArg(rombel)}')">${ico('copy', 13)} Salin kolom deskripsi${tampilJudul ? ' ' + esc(rombel) : ''}</button>
    </div>
    <div class="table-wrap" style="margin-bottom:14px"><table class="tbl">
      <tr><th>#</th><th>Nama</th><th class="num">F</th><th class="num">SLM</th><th class="num">SAS</th>
          <th class="num">NA</th><th class="num">Predikat</th><th>Deskripsi</th></tr>
      ${baris.map((r, i) => `<tr>
        <td>${i + 1}</td>
        <td>${esc(r.s.nama)}</td>
        <td class="num">${angka(r.rf)}</td>
        <td class="num">${angka(r.rs)}</td>
        <td class="num">${angka(r.sas)}</td>
        <td class="num" style="font-weight:900">${angka(r.na)}</td>
        <td class="num">${r.predikat ? `<span class="predikat" style="background:${r.predikat.color}" title="${esc(r.predikat.label)}">${r.predikat.kode}</span>` : '–'}</td>
        <td class="desk-cell">${esc(r.deskripsi) || '<span style="color:var(--muted)">–</span>'}</td>
      </tr>`).join('')}
    </table></div>`;
}

// ── Isi nilai satu kolom ──
function bukaNilai(id, jenis) {
  const el = nilaiPage();
  const { kelas } = nilaiCtx();
  const k = id === 'baru' ? null : nilaiList.find(x => x.id === id);
  if (id === 'baru' && cegahArsip()) return;
  nilaiInputState = {};
  for (const s of siswaKelasUrut(kelas)) {
    const v = k ? num(k.nilai?.[s.id]) : null;
    nilaiInputState[s.id] = v === null ? '' : String(v);
  }
  nilaiDirty = false;
  el.dataset.open = id;
  if (jenis) el.dataset.jenis = jenis;
  renderGNilai();
}

function jumlahTerisi() {
  return Object.values(nilaiInputState).filter(v => num(v) !== null).length;
}

function renderNilaiInput() {
  const el = nilaiPage();
  const { kelas, mapel, open } = nilaiCtx();
  const baru = open === 'baru';
  const k = baru ? null : nilaiList.find(x => x.id === open);
  if (!baru && !k) { el.dataset.open = ''; renderNilaiIndex(); return; }
  // SAS hanya satu per mapel per semester, sesuai RDM.
  const adaSas = kolomNilai(kelas, mapel).some(x => x.jenis === 'sas');
  let jenis = baru ? (el.dataset.jenis || 'formatif') : k.jenis;
  if (baru && jenis === 'sas' && adaSas) jenis = 'formatif';
  const j = NILAI_JENIS_MAP[jenis] || NILAI_JENIS[0];
  const siswa = siswaKelasUrut(kelas);
  const gabungan = kelas.rombel.length > 1;
  el.innerHTML = `
    <div class="card card-sage">
      <div class="section-title" style="justify-content:space-between">
        <span>${ico(baru ? 'plus' : 'pencil', 15)} ${baru ? 'Penilaian Baru' : 'Ubah Penilaian'}</span>
        <span class="badge-mini">${esc(kelas.label)} · ${esc(mapel)}</span>
      </div>
      <div class="input-wrap">
        <label>Jenis Penilaian</label>
        <select id="nk-jenis" class="input" ${baru ? '' : 'disabled'}>
          ${NILAI_JENIS.map(x => `<option value="${x.key}" ${x.key === jenis ? 'selected' : ''} ${baru && x.key === 'sas' && adaSas ? 'disabled' : ''}>${esc(x.label)}${baru && x.key === 'sas' && adaSas ? ' (sudah ada)' : ''}</option>`).join('')}
        </select>
      </div>
      <div class="input-wrap">
        <label>Nama Penilaian</label>
        <input id="nk-nama" class="input" value="${esc(k ? k.nama : '')}" placeholder="${esc(j.contoh)}" ${smtArsip ? 'disabled' : ''}/>
      </div>
      <div class="hint">Nama ini muncul sebagai judul kolom saat diekspor — pakai nama yang sama dengan di RDM agar mudah dicocokkan.</div>
    </div>

    <div class="card">
      <div class="section-title" style="justify-content:space-between">
        <span>${ico('star', 15)} Isian Nilai</span>
        <span class="badge-mini" id="nilai-terisi">${jumlahTerisi()}/${siswa.length} terisi</span>
      </div>
      <div class="hint">Skala 0–100. Kosongkan bila siswa belum dinilai — nilai kosong tidak ikut dihitung.
        <b>Enter</b> pindah ke siswa berikutnya. Satu kolom dari Excel bisa langsung <b>ditempel</b> di kotak siswa pertama.${
        gabungan ? ' Pindah rombel lewat tab; semua rombel tersimpan sekaligus.' : ''}</div>
      <div style="margin:10px 0">
        ${barisInputNilai(kelas) || '<div class="empty">Belum ada data siswa untuk kelas ini.</div>'}
      </div>
    </div>

    <div style="display:flex;gap:10px">
      <button class="btn btn-gray" style="flex:1" onclick="tutupNilaiInput()">${smtArsip ? 'Kembali' : 'Batal'}</button>
      ${smtArsip ? '' : `<button class="btn btn-sage" style="flex:2;padding:13px;font-size:14px" onclick="simpanNilaiKolom()">${ico('save', 15)} Simpan Nilai</button>`}
    </div>`;
}

// Daftar isian nilai, dikelompokkan per rombel pada kelas gabungan supaya
// urutannya tetap sama dengan template RDM tiap rombel.
function barisInputNilai(kelas) {
  const grup = kelas.rombel
    .map(r => ({ r, anggota: urutkanSiswa(anggotaRombel(r), sekolah.urutSiswa) }))
    .filter(g => g.anggota.length);
  // Kelas gabungan: satu tab per rombel agar daftar tidak memanjang.
  // Rombel lain hanya disembunyikan, isiannya tetap ada & ikut tersimpan.
  const tab = grup.length > 1;
  const tabs = tab ? `<div class="tabbar" id="nilai-rombel-tab" style="margin-bottom:8px">${grup.map((g, i) =>
    `<button class="btn-tab ${i ? '' : 'active'}" data-rombel="${esc(g.r)}" onclick="nilaiInputRombel(this)">${esc(g.r)}
      <span class="tab-isi">${terisiRombel(g.anggota)}/${g.anggota.length}</span></button>`).join('')}</div>` : '';
  return tabs + grup.map(({ r, anggota }, gi) => {
    let no = 0;
    return `<div class="nilai-grup" data-rombel="${esc(r)}" ${tab && gi ? 'hidden' : ''}>`
      + anggota.map(s => {
        no++;
        return `
        <div class="absen-row">
          <div style="width:22px;text-align:right;font-size:12px;font-weight:800;color:var(--muted)">${no}</div>
          <div class="absen-nama">${esc(s.nama)}<div class="absen-nisn">NISN ${esc(s.nisn || '-')}</div></div>
          <input class="input nilai-inp" type="number" min="0" max="100" inputmode="numeric" enterkeyhint="next"
            data-sid="${s.id}" value="${esc(nilaiInputState[s.id] ?? '')}"
            oninput="setNilaiInput('${s.id}',this.value)" onchange="normalNilai('${s.id}',this)"
            onpaste="pasteNilai(event,this)" onkeydown="enterNilai(event,this)" ${smtArsip ? 'disabled' : ''}/>
        </div>`;
      }).join('') + '</div>';
  }).join('');
}

const terisiRombel = anggota => anggota.filter(s => num(nilaiInputState[s.id]) !== null).length;

function nilaiInputRombel(btn) {
  const r = btn.dataset.rombel;
  document.querySelectorAll('#nilai-rombel-tab .btn-tab').forEach(b => b.classList.toggle('active', b === btn));
  document.querySelectorAll('#page-g-nilai .nilai-grup').forEach(g => { g.hidden = g.dataset.rombel !== r; });
}

// Kotak isian dalam rombel yang sama (tab aktif); tempel & Enter tidak
// melompat ke rombel lain yang tersembunyi.
const kotakSerombel = inp => [...inp.closest('.nilai-grup').querySelectorAll('.nilai-inp')];

function setNilaiInput(sid, val) {
  nilaiInputState[sid] = val;
  nilaiDirty = true;
  const badge = document.getElementById('nilai-terisi');
  if (badge) badge.textContent = `${jumlahTerisi()}/${Object.keys(nilaiInputState).length} terisi`;
  document.querySelectorAll('#nilai-rombel-tab .btn-tab').forEach(b => {
    const ids = [...document.querySelectorAll(`#page-g-nilai .nilai-grup[data-rombel="${CSS.escape(b.dataset.rombel)}"] .nilai-inp`)]
      .map(i => i.dataset.sid);
    b.querySelector('.tab-isi').textContent = `${ids.filter(id => num(nilaiInputState[id]) !== null).length}/${ids.length}`;
  });
}

// Tempel satu kolom dari Excel/koreksian: nilai dibagikan ke kotak ini dan
// kotak-kotak di bawahnya, satu baris = satu siswa (urutan seperti layar).
function pasteNilai(e, inp) {
  const teks = (e.clipboardData || window.clipboardData)?.getData('text') || '';
  const baris = teks.replace(/\r/g, '').replace(/\n+$/, '').split('\n');
  if (baris.length < 2) return; // satu angka: biarkan perilaku tempel biasa
  e.preventDefault();
  const semua = kotakSerombel(inp);
  const mulai = semua.indexOf(inp);
  const sisa = semua.slice(mulai, mulai + baris.length);
  sisa.forEach((el, i) => {
    el.value = baris[i].split('\t')[0].trim().replace(',', '.');
    normalNilai(el.dataset.sid, el);
  });
  const lebih = baris.length - sisa.length;
  showToast(`${sisa.length} nilai ditempel${lebih > 0 ? `, ${lebih} baris berlebih diabaikan` : ''}.`, lebih <= 0);
}

// Enter → pindah ke siswa berikutnya (cepat saat mengetik dari kertas).
function enterNilai(e, inp) {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const semua = kotakSerombel(inp);
  const next = semua[semua.indexOf(inp) + 1];
  if (next) { next.focus(); next.select(); } else inp.blur();
}

// Rapikan isian saat kursor meninggalkan kotak: bulat & dijepit ke 0–100.
function normalNilai(sid, inp) {
  const n = num(inp.value);
  if (n === null) { inp.value = ''; setNilaiInput(sid, ''); return; }
  const v = Math.min(100, Math.max(0, Math.round(n)));
  inp.value = String(v);
  setNilaiInput(sid, String(v));
}

function tutupNilaiInput() {
  const tutup = () => { nilaiDirty = false; nilaiPage().dataset.open = ''; renderGNilai(); };
  if (nilaiDirty) {
    confirmAction('Batalkan Pengisian',
      'Ada nilai yang belum disimpan. Tinggalkan halaman ini dan buang perubahannya?', tutup);
    return;
  }
  tutup();
}

async function simpanNilaiKolom() {
  if (cegahArsip()) return;
  const el = nilaiPage();
  const { kelas, mapel, open } = nilaiCtx();
  const nama = document.getElementById('nk-nama').value.trim();
  if (!nama) { showToast('Nama penilaian wajib diisi.', false); return; }
  const lama = open === 'baru' ? null : nilaiList.find(x => x.id === open);
  const jenis = lama ? lama.jenis : document.getElementById('nk-jenis').value;
  if (!lama && jenis === 'sas' && kolomNilai(kelas, mapel).some(x => x.jenis === 'sas')) {
    showToast('Sumatif Akhir Semester sudah ada untuk mapel ini.', false); return;
  }
  const nilai = {};
  for (const [sid, v] of Object.entries(nilaiInputState)) {
    const n = num(v);
    if (n !== null) nilai[sid] = Math.min(100, Math.max(0, Math.round(n)));
  }
  const now = Date.now();
  const data = {
    guruId: currentUser.id, mapel,
    // Sama seperti jurnal: label pengisian + rombel yang tercakup, agar leger
    // dan rekap tetap bisa dipecah per rombel.
    rombel: kelas.label,
    rombelGabung: [...kelas.rombel],
    tahunPelajaran: sekolah.tahunPelajaran, semester: sekolah.semester,
    jenis, nama, nilai,
    urut: lama?.urut ?? kolomNilai(kelas, mapel).filter(x => x.jenis === jenis).length + 1,
    createdAt: lama?.createdAt || now,
    updatedAt: now,
  };
  showLoading('Menyimpan nilai...');
  try {
    const id = open === 'baru' ? uid() : open;
    await setDoc(doc(fs, 'jm_nilai', id), data);
    const idx = nilaiList.findIndex(x => x.id === id);
    if (idx >= 0) nilaiList[idx] = { id, ...data }; else nilaiList.push({ id, ...data });
    nilaiDirty = false;
    el.dataset.open = '';
    hideLoading();
    showToast(`Nilai "${nama}" tersimpan.`);
    renderGNilai();
    return;
  } catch (e) { console.error(e); showToast('Gagal menyimpan nilai.', false); }
  hideLoading();
}

function hapusNilai(id) {
  if (cegahArsip()) return;
  const k = nilaiList.find(x => x.id === id);
  if (!k) return;
  const cakupan = rombelDoc(k);
  confirmAction('Hapus Penilaian',
    `Hapus penilaian <b>${esc(k.nama)}</b> beserta seluruh nilai siswa di dalamnya${
      cakupan.length > 1 ? ` (mencakup <b>${esc(cakupan.join(' + '))}</b>)` : ''}? Tindakan ini tidak bisa dibatalkan.`,
    async () => {
      showLoading('Menghapus...');
      try {
        await deleteDoc(doc(fs, 'jm_nilai', id));
        nilaiList = nilaiList.filter(x => x.id !== id);
        showToast('Penilaian dihapus.');
        renderGNilai();
      } catch (e) { console.error(e); showToast('Gagal menghapus.', false); }
      hideLoading();
    });
}

// ── Salin & ekspor ──
// Disalin satu nilai per baris, urut sesuai urutan siswa terpilih, supaya bisa
// langsung di-paste ke satu kolom template Excel RDM.
async function salinTeks(teks, pesan) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(teks);
    } else {
      const ta = document.createElement('textarea');
      ta.value = teks;
      ta.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove();
    }
    showToast(pesan);
  } catch (e) { console.error(e); showToast('Gagal menyalin ke papan klip.', false); }
}

// Salinan selalu untuk SATU rombel — template RDM disusun per rombel.
function salinKolom(id, rombel) {
  const { kelas, mapel } = nilaiCtx();
  const target = rombel || kelas?.rombel[0];
  if (!target) { showToast('Pilih kelas terlebih dahulu.', false); return; }
  const { baris } = hitungLeger(kelasSatu(target), mapel);
  if (!baris.length) { showToast('Belum ada siswa.', false); return; }
  const suffix = kelas.rombel.length > 1 ? ` (${target})` : '';
  if (id === 'na') { salinTeks(baris.map(r => bulat(r.na) ?? '').join('\n'), `Kolom NA${suffix} disalin.`); return; }
  if (id === 'deskripsi') { salinTeks(baris.map(r => r.deskripsi).join('\n'), `Kolom deskripsi${suffix} disalin.`); return; }
  const k = nilaiList.find(x => x.id === id);
  if (!k) return;
  salinTeks(baris.map(r => num(k.nilai?.[r.s.id]) ?? '').join('\n'), `Kolom "${k.nama}"${suffix} disalin.`);
}

async function exportNilai() {
  const { kelas, mapel } = nilaiCtx();
  if (!kelas || !mapel) { showToast('Pilih kelas dan mapel terlebih dahulu.', false); return; }
  showLoading('Menyiapkan ekspor...');
  try {
    const XLSX = await ensureXLSX();
    if (!kolomNilai(kelas, mapel).length) { hideLoading(); showToast('Belum ada penilaian untuk diekspor.', false); return; }
    const wb = XLSX.utils.book_new();
    const gabungan = kelas.rombel.length > 1;
    const identitas = (r, i) => ({ No: i + 1, NISN: r.s.nisn || '', Nama: r.s.nama });
    // Satu set lembar per rombel — siap disalin ke template RDM masing-masing.
    for (const rombel of kelas.rombel) {
      const { grup, baris } = hitungLeger(kelasSatu(rombel), mapel);
      if (!baris.length) continue;
      const namaSheet = (dasar) => (gabungan ? `${dasar} ${rombel}` : dasar).slice(0, 31);
      for (const j of NILAI_JENIS) {
        const list = grup[j.key] || [];
        if (!list.length) continue;
        // Nama kolom harus unik agar tidak saling menimpa di sheet.
        const dipakai = new Set();
        const judul = list.map(k => {
          let l = k.nama, n = 2;
          while (dipakai.has(l)) l = `${k.nama} (${n++})`;
          dipakai.add(l);
          return l;
        });
        const rows = baris.map((r, i) => {
          const o = identitas(r, i);
          list.forEach((k, c) => { o[judul[c]] = num(k.nilai?.[r.s.id]) ?? ''; });
          return o;
        });
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), namaSheet(j.sheet));
      }
      const leger = baris.map((r, i) => ({
        ...identitas(r, i),
        'Rata Formatif': bulat(r.rf) ?? '',
        'Rata Sumatif LM': bulat(r.rs) ?? '',
        'SAS': r.sas ?? '',
        'Nilai Akhir': bulat(r.na) ?? '',
        'Predikat': r.predikat?.label || '',
        'Deskripsi': r.deskripsi,
      }));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(leger), namaSheet('Leger'));
    }
    if (!wb.SheetNames.length) { hideLoading(); showToast('Belum ada data siswa untuk diekspor.', false); return; }
    xlsxDownload(wb, `nilai_${kelas.label.replace(/\+/g, '-')}_${mapel.replace(/\W+/g, '')}_${smtLihat().semester}_${smtLihat().tp.replace('/', '-')}.xlsx`);
    showToast('Nilai diekspor.');
  } catch (e) { console.error(e); showToast('Gagal ekspor.', false); }
  hideLoading();
}

// PDF daftar nilai bertanda tangan — bukti asesmen untuk akreditasi.
// Kolomnya sama persis dengan ekspor RDM (barisRDM), satu bagian per rombel.
async function pdfNilai(guru, mapel, rombelList, sumber) {
  const bagian = rombelList.map(rombel => ({ rombel, rows: barisRDM(rombel, mapel, sumber) })).filter(b => b.rows.length);
  if (!bagian.length || !kolomNilai({ rombel: rombelList }, mapel, sumber).length) {
    showToast('Belum ada penilaian untuk dicetak.', false); return;
  }
  showLoading('Menyiapkan PDF...');
  try {
    const pdf = await buildNilaiPDF({ sekolah, guru, mapel, kktp: kktpUntuk(mapel), bagian });
    pdfDownload(pdf, namaFileNilai(mapel, rombelList.join('-'), smtLihat().semester));
    showToast('PDF daftar nilai dibuat.');
  } catch (e) { console.error(e); showToast('Gagal membuat PDF. Periksa koneksi internet.', false); }
  hideLoading();
}
function exportPdfNilai() {
  const { kelas, mapel } = nilaiCtx();
  if (!kelas || !mapel) { showToast('Pilih kelas dan mapel terlebih dahulu.', false); return; }
  return pdfNilai(currentUser, mapel, kelas.rombel, nilaiList);
}
function exportPdfDetailNilai(kunci) {
  const [guruId, mapel, rombel] = kunci.split('|');
  const guru = guruList.find(g => g.id === guruId) || { nama: namaGuru(guruId) };
  return pdfNilai(guru, mapel, [rombel], nilaiAktif().filter(n => n.guruId === guruId));
}

function renderGRekap() { renderRekapPage('page-g-rekap', true); }

// Halaman Akun guru: profil/data diri saja. Password TIDAK bisa diganti
// dari sini — pengelolaan password hanya lewat akun admin.
const PENDIDIKAN_LIST = ['SMA/MA/SMK', 'D3', 'S1', 'S2', 'S3'];
const STATUS_PEG_LIST = ['GTY (Guru Tetap Yayasan)', 'GTT / Honorer', 'PNS', 'PPPK', 'Lainnya'];

function renderGAkun() {
  const u = currentUser;
  const inp = (id, label, val, extra = '') =>
    `<div class="input-wrap"><label>${label}</label><input id="${id}" class="input" value="${esc(val || '')}" ${extra}/></div>`;
  const sel = (id, label, list, val) =>
    `<div class="input-wrap"><label>${label}</label><select id="${id}" class="input">
      <option value="">— pilih —</option>
      ${list.map(x => `<option ${x === val ? 'selected' : ''}>${esc(x)}</option>`).join('')}
    </select></div>`;
  const el = document.getElementById('page-g-akun');
  el.innerHTML = `
    <div class="card card-sage">
      <div class="section-title">${ico('user',15)} Akun Saya</div>
      <div class="hint" style="font-size:13px;line-height:1.7">
        <b>${esc(u.nama)}</b><br>
        Username: <b>${esc(u.username)}</b><br>
        Mapel: ${esc((u.mapel || []).join(', ') || '-')}
      </div>
      <div class="hint" style="margin-top:8px">Nama, username, mapel, dan password dikelola oleh admin. Hubungi admin bila perlu perubahan.</div>
    </div>
    <div class="card">
      <div class="section-title">${ico('user',15)} Data Diri</div>
      ${inp('pf-nip', 'NIP / NUPTK', u.nip)}
      <div class="grid2">
        ${inp('pf-tempat-lahir', 'Tempat Lahir', u.tempatLahir)}
        ${inp('pf-tgl-lahir', 'Tanggal Lahir', u.tglLahir, 'type="date"')}
      </div>
      <div class="input-wrap"><label>Jenis Kelamin</label><select id="pf-jk" class="input">
        <option value="">— pilih —</option>
        <option ${u.jk === 'Laki-laki' ? 'selected' : ''}>Laki-laki</option>
        <option ${u.jk === 'Perempuan' ? 'selected' : ''}>Perempuan</option>
      </select></div>
      <div class="input-wrap"><label>Alamat</label><textarea id="pf-alamat" class="input" rows="2">${esc(u.alamat || '')}</textarea></div>
      <div class="grid2">
        ${inp('pf-hp', 'No. HP / WA', u.hp, 'inputmode="tel"')}
        ${inp('pf-email', 'Email', u.email, 'type="email"')}
      </div>
    </div>
    <div class="card">
      <div class="section-title">${ico('grad',15)} Data Pendidikan / Lulusan</div>
      ${sel('pf-pendidikan', 'Pendidikan Terakhir', PENDIDIKAN_LIST, u.pendidikan)}
      ${inp('pf-jurusan', 'Program Studi / Jurusan', u.jurusan)}
      ${inp('pf-kampus', 'Perguruan Tinggi / Almamater', u.kampus)}
      ${inp('pf-tahun-lulus', 'Tahun Lulus', u.tahunLulus, 'inputmode="numeric" placeholder="cth: 2018"')}
    </div>
    <div class="card">
      <div class="section-title">${ico('clipboard',15)} Data Kepegawaian</div>
      ${sel('pf-status-peg', 'Status Kepegawaian', STATUS_PEG_LIST, u.statusPeg)}
      ${inp('pf-tmt', 'TMT Mulai Mengajar', u.tmt, 'type="date"')}
    </div>
    <button class="btn btn-sage" style="width:100%;padding:13px" onclick="simpanProfilGuru()">${ico('save',14)} Simpan Data Guru</button>`;
}

async function simpanProfilGuru() {
  const v = id => document.getElementById(id).value.trim();
  const tahunLulus = v('pf-tahun-lulus');
  if (tahunLulus && !/^\d{4}$/.test(tahunLulus)) { showToast('Tahun lulus harus 4 angka, cth: 2018.', false); return; }
  const profil = {
    nip: v('pf-nip'),
    tempatLahir: v('pf-tempat-lahir'),
    tglLahir: v('pf-tgl-lahir'),
    jk: v('pf-jk'),
    alamat: v('pf-alamat'),
    hp: v('pf-hp'),
    email: v('pf-email'),
    pendidikan: v('pf-pendidikan'),
    jurusan: v('pf-jurusan'),
    kampus: v('pf-kampus'),
    tahunLulus,
    statusPeg: v('pf-status-peg'),
    tmt: v('pf-tmt'),
  };
  showLoading('Menyimpan...');
  try {
    await setDoc(doc(fs, 'jm_guru', currentUser.id), { ...stripId(currentUser), ...profil });
    Object.assign(currentUser, profil);
    showToast('Data guru berhasil disimpan.');
  } catch (e) { console.error(e); showToast('Gagal menyimpan.', false); }
  hideLoading();
}
function stripId(u) { const { id, role, pwHash, ...rest } = u; return rest; }

// ═══════════════════ ADMIN: BERANDA ═══════════════════
async function renderAHome() {
  const el = document.getElementById('page-a-home');
  el.innerHTML = `<div class="empty">Memuat...</div>`;
  let today = [];
  try { today = await jurnalByTanggal(dk()); } catch (e) {}
  today.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  el.innerHTML = `
    <div class="card card-sage">
      <div style="font-size:15px;font-weight:800">${esc(sekolah.nama)}</div>
      <div class="hint" style="margin-top:3px">${esc(fmtTanggal(dk()))} · TP ${esc(sekolah.tahunPelajaran)} · Semester ${esc(sekolah.semester)}</div>
    </div>
    <div class="stat-grid">
      <div class="stat"><div class="num" style="color:var(--sage2)">${guruList.length}</div><div class="lbl">Guru</div></div>
      <div class="stat"><div class="num" style="color:var(--teal2)">${siswaAktifList().length}</div><div class="lbl">Siswa aktif</div></div>
      <div class="stat"><div class="num" style="color:var(--lavender2)">${rombelList().length}</div><div class="lbl">Rombel</div></div>
      <div class="stat"><div class="num" style="color:var(--amber2)">${today.length}</div><div class="lbl">Jurnal hari ini</div></div>
    </div>
    <div class="card">
      <div class="section-title">${ico('book-open',15)} Jurnal Masuk Hari Ini</div>
      ${today.length ? today.map(j => jurnalItemHTML(j, true)).join('') : `<div class="empty">Belum ada jurnal masuk hari ini.</div>`}
    </div>`;
}

// ═══════════════════ ADMIN: KELOLA GURU ═══════════════════
function renderAGuru() {
  const el = document.getElementById('page-a-guru');
  el.innerHTML = `
    <div class="card">
      <div class="section-title" style="justify-content:space-between">
        <span>${ico('users',15)} Akun Guru <span class="badge-mini">${guruList.length}</span></span>
        <button class="btn btn-sage" onclick="openModalGuru()">${ico('plus',14)} Tambah</button>
      </div>
      <div class="hint" style="margin-bottom:6px">Password guru hanya dikelola dari sini: atur lewat tombol Edit, atau reset ke <b>${GURU_DEFAULT_PW}</b> dengan tombol kunci.</div>
      ${guruList.length ? guruList.map(g => `
        <div class="item">
          <div class="avatar">${esc((g.nama || '?')[0].toUpperCase())}</div>
          <div class="grow">
            <div class="t1">${esc(g.nama)}</div>
            <div class="t2">@${esc(g.username)}${g.nip ? ' · ' + esc(g.nip) : ''}<br>${esc((g.mapel || []).join(', ') || 'Belum ada mapel')}</div>
          </div>
          <button class="btn-icon" title="Edit" onclick="openModalGuru('${g.id}')">${ico('pencil',16)}</button>
          <button class="btn-icon" title="Reset password" onclick="resetPwGuru('${g.id}')">${ico('key',16)}</button>
          <button class="btn-icon" title="Hapus" onclick="hapusGuru('${g.id}')">${ico('trash',16)}</button>
        </div>`).join('') : `<div class="empty">Belum ada akun guru. Klik tombol Tambah.</div>`}
    </div>
    <div class="card">
      <div class="section-title" style="justify-content:space-between">
        <span>${ico('clipboard',15)} Rekap Data Guru</span>
        <button class="btn-ghost" onclick="exportDataGuru()">${ico('download',13)} Ekspor Excel</button>
      </div>
      <div class="hint" style="margin-bottom:8px">Data diri, pendidikan, dan kepegawaian yang diisi masing-masing guru di menu Akun. Geser tabel ke samping untuk melihat kolom lainnya.</div>
      ${guruList.length ? rekapDataGuruTable() : `<div class="empty">Belum ada data guru.</div>`}
    </div>`;
}

// Nilai sel rekap: '-' bila belum diisi guru.
const dg = v => esc(v || '-');

function rekapDataGuruTable() {
  return `
    <div class="table-wrap"><table class="tbl" style="min-width:1250px">
      <tr>
        <th>No</th><th>Nama</th><th>NIP / NUPTK</th><th>JK</th><th>Tempat, Tgl Lahir</th>
        <th>No. HP / WA</th><th>Email</th><th>Pendidikan</th><th>Jurusan</th><th>Almamater</th>
        <th class="num">Thn Lulus</th><th>Status Kepegawaian</th><th>TMT</th><th>Mapel</th><th>Alamat</th>
      </tr>
      ${guruList.map((g, i) => `
      <tr>
        <td class="num">${i + 1}</td>
        <td style="white-space:nowrap;font-weight:800">${esc(g.nama)}</td>
        <td>${dg(g.nip)}</td>
        <td class="num">${g.jk ? esc(g.jk[0]) : '-'}</td>
        <td style="white-space:nowrap">${g.tempatLahir || g.tglLahir ? `${dg(g.tempatLahir)}, ${dg(g.tglLahir)}` : '-'}</td>
        <td>${dg(g.hp)}</td>
        <td>${dg(g.email)}</td>
        <td>${dg(g.pendidikan)}</td>
        <td>${dg(g.jurusan)}</td>
        <td>${dg(g.kampus)}</td>
        <td class="num">${dg(g.tahunLulus)}</td>
        <td>${dg(g.statusPeg)}</td>
        <td style="white-space:nowrap">${dg(g.tmt)}</td>
        <td>${dg((g.mapel || []).join(', '))}</td>
        <td>${dg(g.alamat)}</td>
      </tr>`).join('')}
    </table></div>`;
}

async function exportDataGuru() {
  if (!guruList.length) { showToast('Belum ada data guru.', false); return; }
  showLoading('Menyiapkan ekspor...');
  try {
    const XLSX = await ensureXLSX();
    const rows = guruList.map((g, i) => ({
      No: i + 1,
      Nama: g.nama,
      Username: g.username,
      'NIP / NUPTK': g.nip || '',
      'Jenis Kelamin': g.jk || '',
      'Tempat Lahir': g.tempatLahir || '',
      'Tanggal Lahir': g.tglLahir || '',
      'No. HP / WA': g.hp || '',
      Email: g.email || '',
      'Pendidikan Terakhir': g.pendidikan || '',
      'Program Studi / Jurusan': g.jurusan || '',
      'Perguruan Tinggi / Almamater': g.kampus || '',
      'Tahun Lulus': g.tahunLulus || '',
      'Status Kepegawaian': g.statusPeg || '',
      'TMT Mengajar': g.tmt || '',
      'Mata Pelajaran': (g.mapel || []).join(', '),
      Alamat: g.alamat || '',
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = Object.keys(rows[0]).map(k => ({ wch: Math.max(k.length + 2, 14) }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Data Guru');
    xlsxDownload(wb, `rekap_data_guru_${dk()}.xlsx`);
    showToast(`Data ${guruList.length} guru diekspor.`);
  } catch (e) { console.error(e); showToast('Gagal ekspor.', false); }
  hideLoading();
}

function openModalGuru(id) {
  editGuruId = id || null;
  const g = id ? guruList.find(x => x.id === id) : null;
  document.getElementById('modal-guru-title').textContent = g ? 'Edit Guru' : 'Tambah Guru';
  document.getElementById('mg-nama').value = g?.nama || '';
  document.getElementById('mg-nip').value = g?.nip || '';
  document.getElementById('mg-user').value = g?.username || '';
  mgMapelState = new Set(g?.mapel || []);
  renderMgMapel();
  document.getElementById('mg-pass').value = '';
  document.getElementById('mg-pw-info').innerHTML = g
    ? 'Kosongkan kolom password bila tidak ingin mengubahnya. Guru tidak dapat mengganti password sendiri.'
    : `Bila kolom password dikosongkan, akun baru memakai password awal <b>${GURU_DEFAULT_PW}</b>.`;
  openModal('modal-guru');
}
function renderMgMapel() {
  document.getElementById('mg-mapel').innerHTML = sekolah.mapel.map(m =>
    `<div class="chip ${mgMapelState.has(m) ? 'on' : ''}" onclick="toggleMgMapel(this)" data-m="${esc(m)}">${esc(m)}</div>`).join('');
}
function toggleMgMapel(el) {
  const m = el.dataset.m;
  mgMapelState.has(m) ? mgMapelState.delete(m) : mgMapelState.add(m);
  el.classList.toggle('on', mgMapelState.has(m));
}

async function simpanGuru() {
  const nama = document.getElementById('mg-nama').value.trim();
  const nip = document.getElementById('mg-nip').value.trim();
  const username = document.getElementById('mg-user').value.trim().toLowerCase();
  if (!nama || !username) { showToast('Nama dan username wajib diisi.', false); return; }
  if (!/^[a-z0-9._-]{3,}$/.test(username)) { showToast('Username minimal 3 karakter (huruf/angka/titik).', false); return; }
  if (guruList.some(g => g.username === username && g.id !== editGuruId)) { showToast('Username sudah dipakai guru lain.', false); return; }
  const passBaru = document.getElementById('mg-pass').value;
  if (passBaru && passBaru.length < 6) { showToast('Password minimal 6 karakter.', false); return; }
  showLoading('Menyimpan...');
  try {
    const id = editGuruId || uid();
    const old = editGuruId ? guruList.find(g => g.id === editGuruId) : null;
    const keyLama = old ? kunciAkun('guru', old.username) : null;
    const akunLamaDoc = keyLama ? await getAkun(keyLama) : null;
    const pwHash = passBaru ? await hashPw(passBaru)
      : (akunLamaDoc?.pwHash || old?.pwHash || await hashPw(GURU_DEFAULT_PW));
    // Merge dengan data lama agar profil (data diri/pendidikan) yang diisi guru tidak hilang.
    // Hash password disimpan terpisah di jm_akun yang tidak bisa dibaca guru.
    const { id: _oldId, pwHash: _oldPw, ...oldData } = old || {};
    await setDoc(doc(fs, 'jm_guru', id), { ...oldData, nama, nip, username, mapel: [...mgMapelState] });
    await setDoc(doc(fs, 'jm_akun', kunciAkun('guru', username)), { role: 'guru', username, guruId: id, pwHash });
    if (keyLama && keyLama !== kunciAkun('guru', username)) await deleteDoc(doc(fs, 'jm_akun', keyLama));
    await loadGuru();
    closeModal('modal-guru');
    showToast(old
      ? 'Data guru diperbarui.' + (passBaru ? ' Password baru tersimpan.' : '')
      : `Akun guru dibuat (password: ${passBaru ? 'sesuai isian' : GURU_DEFAULT_PW}).`);
    renderAGuru();
  } catch (e) { console.error(e); showToast('Gagal menyimpan.', false); }
  hideLoading();
}

function resetPwGuru(id) {
  const g = guruList.find(x => x.id === id); if (!g) return;
  confirmAction('Reset Password', `Password <b>${esc(g.nama)}</b> akan direset menjadi <b>${GURU_DEFAULT_PW}</b>. Lanjutkan?`, async () => {
    showLoading('Mereset...');
    try {
      const pwHash = await hashPw(GURU_DEFAULT_PW);
      // Sesi guru yang sedang login otomatis tidak berlaku (hash berubah).
      await setDoc(doc(fs, 'jm_akun', kunciAkun('guru', g.username)), { role: 'guru', username: g.username, guruId: id, pwHash });
      showToast('Password direset ke ' + GURU_DEFAULT_PW);
    } catch (e) { showToast('Gagal mereset.', false); }
    hideLoading();
  });
}

function hapusGuru(id) {
  const g = guruList.find(x => x.id === id); if (!g) return;
  confirmAction('Hapus Akun Guru', `Akun <b>${esc(g.nama)}</b> akan dihapus (jurnal yang sudah dibuat tetap tersimpan). Lanjutkan?`, async () => {
    showLoading('Menghapus...');
    try {
      await deleteDoc(doc(fs, 'jm_akun', kunciAkun('guru', g.username)));
      await deleteDoc(doc(fs, 'jm_guru', id));
      await loadGuru();
      showToast('Akun guru dihapus.');
      renderAGuru();
    } catch (e) { showToast('Gagal menghapus.', false); }
    hideLoading();
  });
}

// ═══════════════════ ADMIN: KELOLA SISWA ═══════════════════
// Data siswa madrasah bergerak sepanjang tahun: ada yang pindah sekolah,
// berhenti, masuk di tengah semester, pindah rombel, dan setiap kenaikan
// kelas seluruh rombel bergeser satu tingkat. Semua itu ditangani di sini
// TANPA menghapus data — jurnal, absensi, dan nilai yang sudah mencatat nama
// siswa tetap utuh; yang berubah hanya rombel dan status siswanya.

// Badge kecil status siswa (tidak ditampilkan untuk siswa aktif agar daftar
// harian tetap bersih).
function badgeStatus(s, selalu = false) {
  const st = SISWA_STATUS_MAP[statusSiswa(s)];
  if (st.key === 'aktif' && !selalu) return '';
  return `<span class="badge" style="background:${st.bg};color:${st.color}">${esc(st.label)}</span>`;
}
function ketStatus(s) {
  const bagian = [];
  if (s.statusTgl) bagian.push(fmtTanggal(s.statusTgl));
  if (s.statusKet) bagian.push(s.statusKet);
  return bagian.join(' · ');
}

function aSiswaCtx() {
  const el = document.getElementById('page-a-siswa');
  // Bawaan: rombel pertama, agar daftar tidak memuat seluruh siswa sekaligus.
  const rombel = el.dataset.rombel ?? (rombelListSiswa()[0] || '');
  return { el, rombel, status: el.dataset.status || 'aktif', cari: (el.dataset.cari || '').trim().toLowerCase() };
}
// Daftar yang sedang ditampilkan — dipakai juga oleh ekspor Excel.
function aSiswaList() {
  const { rombel, status, cari } = aSiswaCtx();
  // Pencarian menelusuri semua rombel.
  let list = cari ? siswaList.filter(s => s.nama.toLowerCase().includes(cari) || String(s.nisn || '').includes(cari))
    : rombel ? siswaByRombelSemua(rombel) : siswaList;
  if (status === 'aktif') list = list.filter(siswaAktif);
  else if (status === 'nonaktif') list = list.filter(s => !siswaAktif(s));
  else if (status !== 'semua') list = list.filter(s => statusSiswa(s) === status);
  return list;
}

function renderASiswa() {
  const { el, rombel: filter, status } = aSiswaCtx();
  const nonAktif = siswaNonAktifList().length;
  const pilihan = [...rombelListSiswa(), ''];
  el.innerHTML = `
    <div class="card">
      <div class="section-title" style="justify-content:space-between">
        <span>${ico('grad',15)} Data Siswa <span class="badge-mini" id="a-siswa-jml"></span></span>
        <span style="display:flex;gap:6px">
          <button class="btn-ghost" onclick="openModalUpload()">${ico('upload',13)} Upload</button>
          <button class="btn btn-sage" onclick="openModalSiswa()">${ico('plus',14)} Tambah</button>
        </span>
      </div>
      <div class="chipbar">${pilihan.map(r =>
        `<button class="btn-tab ${r === filter ? 'active' : ''}" onclick="aSiswaFilter('${escArg(r)}')">${r ? esc(r) : 'Semua'}</button>`).join('')}</div>
      <div class="filter-row">
        <input class="input" type="search" placeholder="Cari nama / NISN" value="${esc(el.dataset.cari || '')}" oninput="aSiswaCari(this.value)"/>
        <select class="input" onchange="aSiswaFilterStatus(this.value)">
          <option value="aktif" ${status === 'aktif' ? 'selected' : ''}>Aktif saja</option>
          <option value="semua" ${status === 'semua' ? 'selected' : ''}>Semua status</option>
          <option value="nonaktif" ${status === 'nonaktif' ? 'selected' : ''}>Sudah keluar (semua)</option>
          ${SISWA_STATUS.filter(x => x.key !== 'aktif').map(x =>
            `<option value="${x.key}" ${status === x.key ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}
        </select>
      </div>
      <div class="filter-row">
        <button class="btn-ghost" onclick="exportDataSiswa()">${ico('download',13)} Ekspor Excel</button>
        <button class="btn-ghost" onclick="openModalNaik()">${ico('repeat',13)} Kenaikan Kelas</button>
        ${filter ? `<button class="btn-ghost" onclick="kelolaRombel('${escArg(filter)}')">${ico('users',13)} Kelola ${esc(filter)}</button>
        <button class="btn-ghost" style="color:var(--rose2)" onclick="hapusSiswaRombel('${escArg(filter)}')">${ico('trash',13)} Hapus rombel ini</button>` : ''}
      </div>
      ${status === 'aktif' && nonAktif ? `<div class="hint" style="margin-bottom:8px">${nonAktif} siswa yang sudah pindah/berhenti/lulus disembunyikan — pilih <b>Semua status</b> untuk melihatnya.</div>` : ''}
      <div id="a-siswa-list"></div>
    </div>`;
  renderASiswaList();
}

// Hanya daftar yang digambar ulang saat mengetik pencarian, agar kotak cari
// tidak kehilangan fokus.
function renderASiswaList() {
  const list = aSiswaList();
  document.getElementById('a-siswa-jml').textContent =
    list.length + (list.length !== siswaList.length ? ' / ' + siswaList.length : '');
  document.getElementById('a-siswa-list').innerHTML = list.length ? list.map(s => {
    const aktif = siswaAktif(s);
    return `
    <div class="item"${aktif ? '' : ' style="opacity:.72"'}>
      <div class="avatar" style="font-size:12px">${esc(s.rombel)}</div>
      <div class="grow">
        <div class="t1">${esc(s.nama)}</div>
        <div class="t2">${aktif ? '' : badgeStatus(s) + ' '}NISN ${esc(s.nisn || '-')}${!aktif && ketStatus(s) ? ' · ' + esc(ketStatus(s)) : ''}</div>
      </div>
      <button class="btn-icon" title="Pindah rombel / mutasi keluar" onclick="openModalMutasi('${s.id}')">${ico('repeat',16)}</button>
      <button class="btn-icon" title="Edit data" onclick="openModalSiswa('${s.id}')">${ico('pencil',16)}</button>
      <button class="btn-icon" title="Hapus permanen" onclick="hapusSiswa('${s.id}')">${ico('trash',16)}</button>
    </div>`; }).join('') : `<div class="empty">Tidak ada siswa pada filter ini.<br>Gunakan tombol Tambah atau Upload untuk mengisi data.</div>`;
}

async function exportDataSiswa() {
  const { rombel: filter } = aSiswaCtx();
  const list = aSiswaList();
  if (!list.length) { showToast('Tidak ada data siswa pada filter ini.', false); return; }
  showLoading('Menyiapkan ekspor...');
  try {
    const XLSX = await ensureXLSX();
    const rows = list.map((s, i) => ({
      No: i + 1, Nama: s.nama, Rombel: s.rombel, NISN: s.nisn || '',
      Status: SISWA_STATUS_MAP[statusSiswa(s)].label,
      'Tanggal Status': s.statusTgl || '',
      Keterangan: s.statusKet || '',
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [{ wch: 5 }, { wch: 32 }, { wch: 9 }, { wch: 15 }, { wch: 16 }, { wch: 13 }, { wch: 30 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, filter ? `Siswa ${filter}` : 'Semua Siswa');
    xlsxDownload(wb, `rekap_data_siswa${filter ? '_' + filter : ''}_${dk()}.xlsx`);
    showToast(`Data ${list.length} siswa diekspor.`);
  } catch (e) { console.error(e); showToast('Gagal ekspor.', false); }
  hideLoading();
}
function aSiswaFilter(v) {
  const el = document.getElementById('page-a-siswa');
  el.dataset.rombel = v; el.dataset.cari = '';
  renderASiswa();
}
function aSiswaCari(v) {
  document.getElementById('page-a-siswa').dataset.cari = v;
  renderASiswaList();
}
function aSiswaFilterStatus(v) {
  document.getElementById('page-a-siswa').dataset.status = v;
  renderASiswa();
}

function openModalSiswa(id) {
  editSiswaId = id || null;
  const s = id ? siswaList.find(x => x.id === id) : null;
  document.getElementById('modal-siswa-title').textContent = s ? 'Edit Siswa' : 'Tambah Siswa';
  document.getElementById('ms-nama').value = s?.nama || '';
  document.getElementById('ms-nisn').value = s?.nisn || '';
  const sel = document.getElementById('ms-rombel');
  sel.innerHTML = rombelListSiswa().map(r => `<option value="${esc(r)}">${esc(r)}</option>`).join('');
  if (s) sel.value = s.rombel;
  // Status & riwayat mutasi hanya informatif di sini; perubahannya lewat modal
  // Mutasi agar tanggal dan keterangannya ikut tercatat.
  const info = document.getElementById('ms-status');
  info.innerHTML = s ? `
    <div class="opt" style="display:flex;align-items:center;gap:8px;justify-content:space-between">
      <span>Status: ${badgeStatus(s, true)}${ketStatus(s) ? ` <span class="hint">${esc(ketStatus(s))}</span>` : ''}</span>
      <button class="btn-ghost" onclick="openModalMutasi('${s.id}')">${ico('repeat',13)} Mutasi</button>
    </div>
    ${riwayatMutasiHTML(s)}` : '';
  openModal('modal-siswa');
}

// Jejak perpindahan siswa — sering ditanya saat mengisi buku induk / laporan
// mutasi ke Kemenag.
function riwayatMutasiHTML(s) {
  const r = (s.riwayat || []).slice().reverse();
  if (!r.length) return '';
  return `<div class="hint" style="margin-top:8px"><b>Riwayat mutasi</b><br>${r.map(x => {
    const aksi = MUTASI_LABEL[x.aksi] || x.aksi;
    const arah = x.dari || x.ke ? ` ${esc(x.dari || '?')} → ${esc(x.ke || '?')}` : '';
    return `${esc(fmtTanggal(x.tgl))} — ${esc(aksi)}${arah}${x.ket ? ` (${esc(x.ket)})` : ''}`;
  }).join('<br>')}</div>`;
}

async function simpanSiswa() {
  const nama = document.getElementById('ms-nama').value.trim();
  const rombel = document.getElementById('ms-rombel').value;
  const nisn = document.getElementById('ms-nisn').value.trim();
  if (!nama || !rombel) { showToast('Nama dan rombel wajib diisi.', false); return; }
  showLoading('Menyimpan...');
  try {
    if (editSiswaId) {
      const lama = siswaList.find(x => x.id === editSiswaId);
      const pindah = lama && lama.rombel !== rombel;
      await tulisSiswa(editSiswaId, { nama, rombel, nisn },
        pindah ? { aksi: 'pindah', dari: lama.rombel, ke: rombel } : null);
    } else {
      const id = uid();
      await setDoc(doc(fs, 'jm_siswa', id), siswaDocData({
        nama, rombel, nisn, status: 'aktif',
        riwayat: [{ tgl: dk(), aksi: 'masuk', ke: rombel }],
      }));
    }
    await loadSiswa();
    closeModal('modal-siswa');
    showToast('Data siswa disimpan.');
    renderASiswa();
  } catch (e) { console.error(e); showToast('Gagal menyimpan.', false); }
  hideLoading();
}

// ── Mutasi satu siswa: pindah rombel dan/atau ubah status ──
// Dipakai untuk kejadian sehari-hari: siswa pindah sekolah, berhenti, atau
// digeser ke rombel lain. Data lamanya tidak dihapus.
let mutasiId = null;
let mutasiStatus = 'aktif';

function openModalMutasi(id) {
  const s = siswaList.find(x => x.id === id); if (!s) return;
  mutasiId = id;
  mutasiStatus = statusSiswa(s);
  document.getElementById('mm-nama').innerHTML =
    `<b>${esc(s.nama)}</b> · ${esc(s.rombel)}${s.nisn ? ` · NISN ${esc(s.nisn)}` : ''}`;
  const sel = document.getElementById('mm-rombel');
  sel.innerHTML = rombelListSiswa().map(r => `<option value="${esc(r)}">${esc(r)}</option>`).join('');
  sel.value = s.rombel;
  document.getElementById('mm-tgl').value = s.statusTgl || dk();
  document.getElementById('mm-ket').value = s.statusKet || '';
  renderMutasiStatus();
  closeModal('modal-siswa');
  openModal('modal-mutasi');
}

function renderMutasiStatus() {
  const st = SISWA_STATUS_MAP[mutasiStatus] || SISWA_STATUS_MAP.aktif;
  document.getElementById('mm-status').innerHTML = SISWA_STATUS.map(x =>
    `<div class="chip ${x.key === mutasiStatus ? 'on' : ''}" onclick="setMutasiStatus('${x.key}')">${esc(x.label)}</div>`).join('');
  document.getElementById('mm-ket').placeholder = st.ket || 'Keterangan (opsional)';
  document.getElementById('mm-info').innerHTML = mutasiStatus === 'aktif'
    ? 'Siswa aktif tetap muncul di absensi, input nilai, dan lembar cetak.'
    : `Nama siswa berhenti muncul di absensi, input nilai, dan lembar cetak mulai sekarang. Jurnal, absensi, dan nilai yang sudah terisi <b>tetap tersimpan</b> dan tidak berubah.`;
}

function setMutasiStatus(k) {
  mutasiStatus = k;
  renderMutasiStatus();
}

async function simpanMutasi() {
  const s = siswaList.find(x => x.id === mutasiId); if (!s) return;
  const rombel = document.getElementById('mm-rombel').value;
  const tgl = document.getElementById('mm-tgl').value || dk();
  const ket = document.getElementById('mm-ket').value.trim();
  const gantiRombel = rombel !== s.rombel;
  const gantiStatus = mutasiStatus !== statusSiswa(s);
  if (!gantiRombel && !gantiStatus && ket === (s.statusKet || '')) {
    showToast('Tidak ada perubahan.', false); return;
  }
  showLoading('Menyimpan mutasi...');
  try {
    // Siswa yang kembali aktif dibersihkan tanggal/keterangan keluarnya —
    // jejaknya sudah tersimpan di riwayat.
    const patch = mutasiStatus === 'aktif'
      ? { rombel, status: 'aktif', statusTgl: '', statusKet: '' }
      : { rombel, status: mutasiStatus, statusTgl: tgl, statusKet: ket };
    const jejak = gantiStatus
      ? { aksi: 'status', dari: SISWA_STATUS_MAP[statusSiswa(s)].label, ke: SISWA_STATUS_MAP[mutasiStatus].label, ket }
      : (gantiRombel ? { aksi: 'pindah', dari: s.rombel, ke: rombel, ket } : null);
    await tulisSiswa(mutasiId, patch, jejak);
    await loadSiswa();
    closeModal('modal-mutasi');
    showToast(gantiStatus
      ? `${s.nama} ditandai ${SISWA_STATUS_MAP[mutasiStatus].label.toLowerCase()}.`
      : `${s.nama} dipindahkan ke ${rombel}.`);
    renderASiswa();
  } catch (e) { console.error(e); showToast('Gagal menyimpan mutasi.', false); }
  hideLoading();
}

function hapusSiswa(id) {
  const s = siswaList.find(x => x.id === id); if (!s) return;
  confirmAction('Hapus Siswa',
    `Hapus <b>${esc(s.nama)}</b> (${esc(s.rombel)}) dari data siswa secara permanen?<br><br>
     <span class="hint">Untuk siswa yang <b>pindah sekolah atau berhenti</b>, sebaiknya pakai tombol Mutasi — datanya tetap terarsip
     dan rekap absensi/nilai lamanya masih bisa dibaca.</span>`, async () => {
    showLoading('Menghapus...');
    try {
      await deleteDoc(doc(fs, 'jm_siswa', id));
      await loadSiswa();
      showToast('Siswa dihapus.');
      renderASiswa();
    } catch (e) { showToast('Gagal menghapus.', false); }
    hideLoading();
  });
}

function hapusSiswaRombel(rombel) {
  const anggota = siswaByRombelSemua(rombel);
  const n = anggota.length;
  if (!n) { showToast(`Tidak ada siswa pada rombel ${rombel}.`, false); return; }
  confirmAction('Hapus Satu Rombel',
    `<b>${n} siswa</b> pada rombel <b>${esc(rombel)}</b> akan dihapus permanen. Lanjutkan?<br><br>
     <span class="hint">Untuk rombel yang lulus atau naik kelas, pakai <b>Kenaikan Kelas</b> — data siswanya tetap tersimpan.</span>`, async () => {
    showLoading('Menghapus...');
    try {
      for (const s of anggota) await deleteDoc(doc(fs, 'jm_siswa', s.id));
      await loadSiswa();
      delete document.getElementById('page-a-siswa').dataset.rombel;
      showToast(`${n} siswa rombel ${rombel} dihapus.`);
      renderASiswa();
    } catch (e) { showToast('Gagal menghapus.', false); }
    hideLoading();
  });
}

// ── Kenaikan kelas (proses akhir tahun pelajaran) ──
// Sekali jalan untuk seluruh madrasah: tiap rombel digeser ke tingkat
// berikutnya, rombel tingkat akhir diluluskan, dan siswa yang tinggal kelas
// cukup dilepas centangnya. Tidak ada data yang dihapus — siswa yang lulus
// hanya berubah status, sehingga leger & jurnal tahun lalu tetap terbaca.
const NK_LULUS = '__lulus__';
let nkTarget = {};        // {rombelAsal: '' | rombelTujuan | NK_LULUS}
let nkTinggal = new Set(); // id siswa yang TIDAK ikut naik (tinggal kelas)
let nkOpen = '';           // rombel yang daftar siswanya sedang dibuka

// "2026/2027" → "2027/2028". Bentuk lain dibiarkan apa adanya.
function tahunBerikut(tp) {
  const m = String(tp || '').match(/^(\d{4})\s*\/\s*(\d{4})$/);
  return m ? `${Number(m[1]) + 1}/${Number(m[2]) + 1}` : '';
}

function nkRombelAsal() {
  return rombelListSiswa().filter(r => siswaByRombel(r).length);
}

function openModalNaik() {
  const resmi = rombelList();
  nkTarget = {}; nkTinggal = new Set(); nkOpen = '';
  for (const r of nkRombelAsal()) nkTarget[r] = rombelNaik(r, resmi) || '';
  renderModalNaik();
  openModal('modal-naik');
}

function renderModalNaik() {
  const asal = nkRombelAsal();
  const resmi = rombelList();
  const tpBaru = tahunBerikut(sekolah.tahunPelajaran);
  let naik = 0, lulus = 0, tinggal = 0;
  const kartu = asal.map(r => {
    const anggota = siswaByRombel(r);
    const ikut = anggota.filter(s => !nkTinggal.has(s.id));
    const t = nkTarget[r] || '';
    if (t === NK_LULUS) lulus += ikut.length;
    else if (t) naik += ikut.length;
    if (t) tinggal += anggota.length - ikut.length;
    const terbuka = nkOpen === r;
    const semua = ikut.length === anggota.length;
    return `
      <div style="border:1px solid var(--border);border-radius:14px;padding:11px 13px;margin-bottom:9px">
        <div style="display:flex;align-items:center;gap:9px;flex-wrap:wrap">
          <span class="badge-mini">${esc(r)}</span>
          <span class="hint" style="flex:1;min-width:90px">${anggota.length} siswa aktif</span>
          <select class="input" style="width:auto;flex:1;min-width:150px;font-size:14px;padding:8px 11px"
                  onchange="nkSetTarget('${escArg(r)}',this.value)">
            <option value="">— tidak diproses —</option>
            ${resmi.filter(x => x !== r).map(x =>
              `<option value="${esc(x)}" ${t === x ? 'selected' : ''}>Naik ke ${esc(x)}</option>`).join('')}
            <option value="${NK_LULUS}" ${t === NK_LULUS ? 'selected' : ''}>Luluskan (keluar)</option>
          </select>
        </div>
        ${t ? `
        <div style="display:flex;align-items:center;gap:8px;margin-top:7px;flex-wrap:wrap">
          <span class="hint" style="flex:1">${ikut.length} ikut · ${anggota.length - ikut.length} tinggal kelas</span>
          <button class="btn-ghost" onclick="nkToggleDetail('${escArg(r)}')">
            ${ico(terbuka ? 'x' : 'users',13)} ${terbuka ? 'Tutup' : 'Atur siswa'}</button>
        </div>
        ${terbuka ? `
        <label class="hint" style="display:flex;align-items:center;gap:8px;margin:7px 0 3px;cursor:pointer">
          <input type="checkbox" ${semua ? 'checked' : ''} onchange="nkPilihSemua('${escArg(r)}',this.checked)"/> Ikutkan semua
        </label>
        <div style="max-height:170px;overflow-y:auto;border:1px solid var(--border);border-radius:12px;padding:2px 12px">
          ${anggota.map(x => `
            <label style="display:flex;align-items:center;gap:9px;padding:7px 0;border-bottom:1px solid var(--bg2);cursor:pointer;font-size:13px;font-weight:700">
              <input type="checkbox" ${nkTinggal.has(x.id) ? '' : 'checked'} onchange="nkToggleSiswa('${x.id}',this.checked)"/>
              <span style="flex:1">${esc(x.nama)}</span>
              <span class="hint">${nkTinggal.has(x.id) ? 'tinggal kelas' : (t === NK_LULUS ? 'lulus' : '→ ' + esc(t))}</span>
            </label>`).join('')}
        </div>` : ''}` : ''}
      </div>`;
  }).join('');

  document.getElementById('mn-body').innerHTML = `
    <div class="hint" style="margin-bottom:11px">
      Tentukan rombel tujuan tiap rombel, lalu proses sekali jalan. Siswa yang <b>tinggal kelas</b>
      cukup dilepas centangnya. Siswa yang diluluskan tidak dihapus — statusnya menjadi <b>Lulus</b>
      sehingga jurnal, absensi, dan nilainya tetap tersimpan.
    </div>
    ${asal.length ? kartu : '<div class="empty">Belum ada siswa aktif untuk dinaikkan.</div>'}
    ${tpBaru ? `
    <label class="opt" style="display:flex;align-items:center;gap:9px;cursor:pointer;font-size:13px;font-weight:700">
      <input id="mn-tp" type="checkbox"/>
      <span>Sekalian ubah tahun pelajaran ke <b>${esc(tpBaru)}</b> semester <b>Ganjil</b></span>
    </label>` : ''}
    <div class="hint" style="margin-top:10px">
      Ringkasan: <b>${naik} siswa naik kelas</b> · <b>${lulus} lulus</b> · <b>${tinggal} tinggal kelas</b>.
    </div>`;
}

function nkSetTarget(r, v) { nkTarget[r] = v; if (!v && nkOpen === r) nkOpen = ''; renderModalNaik(); }
function nkToggleDetail(r) { nkOpen = nkOpen === r ? '' : r; renderModalNaik(); }
function nkToggleSiswa(id, ikut) { ikut ? nkTinggal.delete(id) : nkTinggal.add(id); renderModalNaik(); }
function nkPilihSemua(r, ikut) {
  for (const s of siswaByRombel(r)) ikut ? nkTinggal.delete(s.id) : nkTinggal.add(s.id);
  renderModalNaik();
}

function prosesKenaikan() {
  // Rencana disusun dari data saat ini SEBELUM ada penulisan, supaya siswa
  // yang baru saja naik ke 8A tidak ikut terbawa lagi saat giliran 8A diproses.
  const ops = [];
  for (const [r, t] of Object.entries(nkTarget)) {
    if (!t) continue;
    for (const s of siswaByRombel(r)) {
      if (nkTinggal.has(s.id)) continue;
      ops.push({ id: s.id, dari: r, ke: t });
    }
  }
  if (!ops.length) { showToast('Belum ada rombel yang dipilih untuk diproses.', false); return; }
  const naik = ops.filter(o => o.ke !== NK_LULUS);
  const lulus = ops.filter(o => o.ke === NK_LULUS);
  const tpBaru = document.getElementById('mn-tp')?.checked ? tahunBerikut(sekolah.tahunPelajaran) : '';
  const rincian = Object.entries(nkTarget).filter(([, t]) => t)
    .map(([r, t]) => `${esc(r)} → ${t === NK_LULUS ? 'Lulus' : esc(t)}`).join(', ');
  confirmAction('Proses Kenaikan Kelas',
    `${rincian}.<br><br><b>${naik.length} siswa</b> naik kelas dan <b>${lulus.length} siswa</b> diluluskan.
     ${nkTinggal.size ? `<b>${nkTinggal.size} siswa</b> tetap di rombelnya (tinggal kelas).` : ''}
     ${tpBaru ? `<br>Tahun pelajaran diubah menjadi <b>${esc(tpBaru)}</b> semester <b>Ganjil</b>.` : ''}
     <br><br><span class="hint">Jurnal, absensi, dan nilai yang sudah tersimpan tidak berubah.</span>`,
    async () => {
      showLoading(`Memproses ${ops.length} siswa...`);
      try {
        for (const o of ops) {
          if (o.ke === NK_LULUS) {
            await tulisSiswa(o.id, {
              status: 'lulus', statusTgl: dk(),
              statusKet: `Lulus TP ${sekolah.tahunPelajaran}`,
            }, { aksi: 'status', dari: o.dari, ke: 'Lulus' });
          } else {
            await tulisSiswa(o.id, { rombel: o.ke }, { aksi: 'naik', dari: o.dari, ke: o.ke });
          }
        }
        if (tpBaru) await saveSekolahDoc({ tahunPelajaran: tpBaru, semester: 'Ganjil' });
        await loadSiswa();
        closeModal('modal-naik');
        showToast(`Kenaikan kelas selesai: ${naik.length} naik, ${lulus.length} lulus.`);
        renderASiswa();
      } catch (e) { console.error(e); showToast('Gagal memproses kenaikan kelas.', false); }
      hideLoading();
    });
}

// ── Upload siswa dari Excel ──
function openModalUpload() {
  document.getElementById('up-file').value = '';
  document.getElementById('up-preview').textContent = '';
  openModal('modal-upload');
}

async function downloadTemplateSiswa() {
  showLoading('Menyiapkan template...');
  try {
    const XLSX = await ensureXLSX();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Nama', 'Rombel', 'NISN', 'Status'],
      ['Ahmad Fauzan', '7A', '0123456789', 'Aktif'],
      ['Muhammad Rizki', '7A', '0123456790', 'Aktif'],
    ]);
    ws['!cols'] = [{ wch: 30 }, { wch: 10 }, { wch: 15 }, { wch: 16 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Siswa');
    xlsxDownload(wb, 'template_data_siswa.xlsx');
  } catch (e) { showToast('Gagal memuat library Excel.', false); }
  hideLoading();
}

async function prosesUploadSiswa() {
  const file = document.getElementById('up-file').files[0];
  if (!file) { showToast('Pilih file terlebih dahulu.', false); return; }
  showLoading('Membaca file...');
  try {
    const XLSX = await ensureXLSX();
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf);
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
    const parsed = bacaBarisSiswa(rows);
    if (!parsed.length) { hideLoading(); showToast('Tidak ada baris valid. Pastikan ada kolom Nama & Rombel.', false); return; }
    // Sisa upload versi lama yang membaca kolom "Jenis Kelamin" sebagai NISN:
    // NISN-nya "L"/"P" (tak mungkin NISN asli) — dibersihkan sekalian.
    const palsu = siswaList.filter(x => /^[LP]$/i.test(String(x.nisn || '').trim()));
    const asli = siswaList.filter(x => !palsu.includes(x));
    // Penulisan rombel siswa asli diutamakan ("7 A" menang atas "7A" buatan upload lama).
    const rombelAda = [...new Set([...asli.map(x => x.rombel), ...rombelListSiswa()])].filter(Boolean);
    const rencana = rencanaUploadSiswa(parsed, asli, rombelAda);
    hideLoading();
    tampilkanTinjauanUpload(parsed, rencana, palsu, asli);
  } catch (e) { console.error(e); hideLoading(); showToast('Gagal membaca file. Pastikan format .xlsx.', false); }
}

// Ringkasan sebelum menyimpan. Baris yang tidak cocok pasti (NISN / nama sama)
// ditinjau admin: pilih "siswa baru" atau pasangkan ke siswa lama; sistem
// sudah memilihkan yang paling mirip bila ada.
function tampilkanTinjauanUpload(parsed, rencana, palsu, asli) {
  const pasti = rencana.filter(x => x.id && !x.mirip);
  // Yang sudah dipasangkan otomatis di atas, agar mudah diperiksa.
  const tinjau = rencana.map((x, i) => ({ x, i })).filter(({ x }) => !x.id || x.mirip)
    .sort((a, b) => b.x.mirip - a.x.mirip);
  const terpakai = new Set(pasti.map(x => x.id));
  const pool = asli.filter(s => !terpakai.has(s.id));
  const nNisn = pasti.filter(x => x.nisnBaru).length;
  const pindahList = pasti.filter(x => x.pindah);
  const daftar = isi => `<div class="hint" style="max-height:110px;overflow:auto;margin:2px 0 4px 12px">${isi.join('<br>')}</div>`;
  const pilihan = ({ x, i }) => {
    const k = kunciNama(x.p.nama);
    const calon = pool.map(s => ({ s, skor: miripNama(k, kunciNama(s.nama)) + (s.rombel === x.p.rombel ? 0.05 : 0) }))
      .sort((a, b) => b.skor - a.skor);
    return `
      <div style="padding:7px 0;border-bottom:1px solid var(--bg2)">
        <div style="font-weight:800;font-size:13px">${esc(x.p.nama)} <span class="hint">(${esc(x.p.rombel)}${x.p.nisn ? ' · NISN ' + esc(x.p.nisn) : ''})</span></div>
        <select class="input up-pil" data-i="${i}" style="margin-top:4px;font-size:13px;padding:7px 10px">
          <option value="">➕ Siswa baru</option>
          <optgroup label="Siswa lama (paling mirip di atas)">
            ${calon.map(({ s, skor }) => `<option value="${s.id}" ${s.id === x.id ? 'selected' : ''}>${esc(s.nama)} (${esc(s.rombel)})${
              s.nisn ? ' · NISN ' + esc(s.nisn) : ''}${skor >= 0.6 ? ` · mirip ${Math.round(Math.min(1, skor) * 100)}%` : ''}</option>`).join('')}
          </optgroup>
        </select>
      </div>`;
  };
  document.getElementById('mc-title').textContent = 'Periksa Sebelum Upload';
  document.getElementById('mc-msg').innerHTML = `
    <b>${parsed.length}</b> baris terbaca.<br>
    • <b>${pasti.length}</b> cocok pasti (NISN / nama sama)${nNisn ? ` — NISN diisi/diperbarui: <b>${nNisn}</b>` : ''}<br>
    ${pindahList.length ? `• <b>${pindahList.length}</b> pindah rombel sesuai berkas:${
      daftar(pindahList.map(x => `${esc(x.p.nama)}: ${esc(x.lama.rombel)} → <b>${esc(x.p.rombel)}</b>`))}` : ''}
    ${palsu.length ? `• <b>${palsu.length}</b> data ganda dari upload sebelumnya (NISN "L"/"P") dihapus<br>` : ''}
    ${tinjau.length ? `
    <div style="margin-top:8px"><b>${tinjau.length}</b> nama perlu dicek — pilih <b>Siswa baru</b> atau pasangkan ke siswa lama:</div>
    <div class="hint" style="margin-bottom:2px">Sudah dipilihkan otomatis bila ada nama yang mirip. Nama &amp; NISN siswa lama akan diganti sesuai berkas.</div>
    <div style="max-height:300px;overflow:auto">${tinjau.map(pilihan).join('')}</div>` : '• Tidak ada siswa baru.'}`;
  document.getElementById('mc-ok').onclick = () => {
    const dipilih = [...document.querySelectorAll('#mc-msg .up-pil')].map(el => ({ i: +el.dataset.i, id: el.value }));
    const ids = dipilih.map(d => d.id).filter(Boolean);
    const ganda = ids.find((id, n) => ids.indexOf(id) !== n);
    if (ganda) {
      showToast(`${siswaList.find(s => s.id === ganda)?.nama || 'Satu siswa'} dipilih untuk dua nama — pilih salah satu saja.`, false);
      return;
    }
    for (const { i, id } of dipilih) {
      const r = rencana[i], lama = id ? asli.find(s => s.id === id) : null;
      Object.assign(r, { id: id || null, lama, pindah: !!(lama && lama.rombel && lama.rombel !== r.p.rombel) });
    }
    closeModal('modal-confirm');
    jalankanUploadSiswa(parsed, rencana, palsu);
  };
  openModal('modal-confirm');
}

// Baca baris Excel → {nama, rombel, nisn, status}. Kolom dicari dari judulnya
// (berkas EMIS/Dapodik bisa memuat kolom lain); kolom pertama yang cocok dipakai.
function bacaBarisSiswa(rows) {
  const norm = k => k.toLowerCase().replace(/[^a-z]/g, '');
  // Kolom Status opsional — memudahkan memasukkan sekaligus siswa yang sudah
  // pindah/berhenti dari berkas dapodik/EMIS tanpa harus mengubah satu per satu.
  const keStatus = v => {
    const t = String(v).trim().toLowerCase();
    return SISWA_STATUS.find(x => x.key === t || x.label.toLowerCase() === t)?.key || '';
  };
  const parsed = [];
  for (const r of rows) {
    let nama = '', rombel = '', nisn = '', status = '';
    for (const [k, v] of Object.entries(r)) {
      const nk = norm(k);
      // startsWith, bukan includes: "Jenis Kelamin" mengandung "nis".
      if (nk.startsWith('nama')) nama ||= String(v).trim();
      else if (nk.startsWith('rombel') || nk.startsWith('kelas')) rombel ||= String(v).trim().toUpperCase();
      else if (nk === 'nisn' || nk === 'nis') nisn ||= String(v).trim();
      else if (nk.startsWith('status')) status ||= keStatus(v);
    }
    if (nama && rombel) parsed.push({ nama, rombel, nisn, status });
  }
  return parsed;
}

// Pasangkan tiap baris dengan siswa yang sudah ada: NISN dulu, lalu nama
// (tanpa beda huruf besar/spasi) bila NISN siswa itu di aplikasi masih kosong.
// Penulisan rombel diseragamkan dengan yang sudah ada ("7A" = "7 A").
function rencanaUploadSiswa(parsed, siswa, rombelAda) {
  const kunci = kunciNama;
  const rombelKey = t => String(t).toUpperCase().replace(/\s+/g, '');
  const rombelMap = {};
  for (const r of rombelAda) rombelMap[rombelKey(r)] ??= r; // yang pertama menang
  const byNisn = new Map(siswa.filter(s => s.nisn).map(s => [String(s.nisn), s]));
  const byNama = new Map();
  for (const s of siswa) {
    if (s.nisn) continue;
    const k = kunci(s.nama);
    byNama.set(k, [...(byNama.get(k) || []), s]);
  }
  const terpakai = new Set();
  const hasil = parsed.map(p => {
    p.rombel = rombelMap[rombelKey(p.rombel)] || p.rombel;
    let s = p.nisn && byNisn.get(p.nisn);
    if (!s) {
      const calon = (byNama.get(kunci(p.nama)) || []).filter(x => !terpakai.has(x.id));
      // Nama kembar: utamakan yang serombel; kalau tetap ragu, anggap baru.
      const serombel = calon.filter(x => x.rombel === p.rombel);
      s = calon.length === 1 ? calon[0] : serombel.length === 1 ? serombel[0] : null;
    }
    if (s) terpakai.add(s.id);
    return { p, s };
  });
  // Putaran kedua: ejaan sedikit berbeda (mis. "HIBATTULAH" vs "HIBATULLAH").
  // Hanya siswa ber-NISN kosong yang belum terpasang, utamakan serombel, dan
  // hanya bila satu calon jelas paling mirip.
  for (const h of hasil) {
    if (h.s) continue;
    const kp = kunci(h.p.nama);
    const calon = siswa.filter(x => !x.nisn && !terpakai.has(x.id))
      .map(x => ({ x, skor: miripNama(kp, kunci(x.nama)) + (x.rombel === h.p.rombel ? 0.05 : 0) }))
      .sort((a, b) => b.skor - a.skor);
    if (calon[0] && calon[0].skor >= 0.85 && (!calon[1] || calon[0].skor - calon[1].skor >= 0.05)) {
      h.s = calon[0].x; h.mirip = true; terpakai.add(h.s.id);
    }
  }
  return hasil.map(({ p, s, mirip }) => ({ p, id: s?.id || null, lama: s || null, mirip: !!mirip,
    pindah: !!(s && s.rombel && s.rombel !== p.rombel),
    nisnBaru: !!(s && p.nisn && String(s.nisn || '') !== p.nisn) }));
}

// Hanya huruf: "MUHAMMAD.AHMADIL" = "Muhammad Ahmadil".
function kunciNama(t) {
  return String(t || '').toUpperCase()
    .replace(/\b(MUH|MOH|MHD|MUHAMAD|MOHAMAD|MOHAMMAD|MUHAMMED|M)\b\.?/g, 'MUHAMMAD') // singkatan umum
    .replace(/[^A-Z]/g, '');
}

// Kemiripan 0–1 berbasis jarak edit (Levenshtein).
function miripNama(a, b) {
  if (!a || !b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[b.length] / Math.max(a.length, b.length);
}

async function jalankanUploadSiswa(parsed, rencana, palsu = []) {
  showLoading(`Mengunggah ${parsed.length} siswa...`);
  try {
    for (const x of palsu) await deleteDoc(doc(fs, 'jm_siswa', x.id));
    let baru = 0, update = 0;
    for (const { p, id, lama, pindah } of rencana) {
      // Siswa yang sudah ada hanya diperbarui datanya; status mutasi dan
      // riwayatnya dipertahankan kecuali berkas memang memuat kolom Status.
      if (id) {
        const patch = { nama: p.nama, rombel: p.rombel, nisn: p.nisn || lama.nisn || '' };
        if (p.status) patch.status = p.status;
        const jejak = pindah ? { aksi: 'pindah', dari: lama.rombel, ke: p.rombel, ket: 'upload Excel' } : null;
        await tulisSiswa(id, patch, jejak);
        update++;
      } else {
        await setDoc(doc(fs, 'jm_siswa', uid()), siswaDocData({
          nama: p.nama, rombel: p.rombel, nisn: p.nisn, status: p.status || 'aktif',
          riwayat: [{ tgl: dk(), aksi: 'masuk', ke: p.rombel }],
        }));
        baru++;
      }
    }
    // Tambahkan rombel baru ke pengaturan agar muncul di semua dropdown.
    await loadSiswa();
    // Buang rombel kosong yang hanya beda spasi dengan rombel lain (mis. "7A"
    // sisa upload lama di samping "7 A").
    const kunciR = r => String(r).toUpperCase().replace(/\s+/g, '');
    const semuaR = [...new Set([...(sekolah.rombel || []), ...parsed.map(p => p.rombel)])];
    const newRombel = semuaR.filter(r => siswaByRombelSemua(r).length
      || !semuaR.some(o => o !== r && kunciR(o) === kunciR(r))).sort(cmpRombel);
    if (newRombel.join('|') !== (sekolah.rombel || []).join('|')) await saveSekolahDoc({ rombel: newRombel });
    closeModal('modal-upload');
    showToast(`Upload selesai: ${baru} siswa baru, ${update} diperbarui${palsu.length ? `, ${palsu.length} data ganda dihapus` : ''}.`);
    renderASiswa();
  } catch (e) { console.error(e); showToast('Gagal menyimpan. Sebagian data mungkin sudah masuk — periksa daftar lalu ulangi upload.', false); await loadSiswa().catch(() => {}); renderASiswa(); }
  hideLoading();
}

// ═══════════════════ ADMIN: MONITOR JURNAL ═══════════════════
async function renderAJurnal() {
  const el = document.getElementById('page-a-jurnal');
  const tgl = el.dataset.tgl || dk();
  const guruF = el.dataset.guru || '';
  el.innerHTML = `
    <div class="card">
      <div class="section-title" style="justify-content:space-between">
        <span>${ico('clipboard',15)} Monitor Jurnal</span>
        <span style="display:flex;gap:6px;flex-wrap:wrap">
          <button class="btn-ghost" onclick="exportJurnalBulan()">${ico('download',13)} Excel sebulan</button>
          <button class="btn-ghost" onclick="exportPdfJurnalGuru()">${ico('download',13)} PDF per guru</button>
          <button class="btn-ghost" onclick="openModalEksporSemua()">${ico('download',13)} Ekspor seluruh data</button>
          <button class="btn-ghost" onclick="openModalFormulir()">${ico('printer',13)} Formulir cetak</button>
        </span>
      </div>
      <div class="filter-row">
        <input class="input" type="date" value="${tgl}" onchange="aJurnalTgl(this.value)"/>
        <select class="input" onchange="aJurnalGuru(this.value)">
          <option value="">Semua guru</option>
          ${guruList.map(g => `<option value="${g.id}" ${g.id === guruF ? 'selected' : ''}>${esc(g.nama)}</option>`).join('')}
        </select>
      </div>
      <div class="hint" style="margin-bottom:8px">Ekspor mengikuti <b>bulan dari tanggal</b> di atas. <b>Excel sebulan</b> memuat jurnal semua guru; <b>PDF per guru</b> mencetak laporan bulanan guru yang dipilih (kop madrasah + kolom tanda tangan). <b>Ekspor seluruh data</b> memuat semua jurnal yang pernah tercatat untuk guru-guru yang dipilih.</div>
      <div id="aj-list"><div class="empty">Memuat...</div></div>
    </div>
    <div class="card" id="aj-verif"><div class="empty">Memuat verifikasi...</div></div>
    <div class="card">
      <div class="section-title" style="justify-content:space-between">
        <span>${ico('chart',15)} Keterlaksanaan</span>
        <span style="display:flex;gap:6px;flex-wrap:wrap">
          <button class="btn-ghost" onclick="renderKeterlaksanaan()">${ico('eye',13)} Tampilkan</button>
          <button class="btn-ghost" onclick="exportKeterlaksanaan()">${ico('download',13)} Excel</button>
        </span>
      </div>
      <div style="margin:4px 0 6px">${pilihSemesterHTML('ajurnal')}</div>${bannerArsip('ajurnal')}
      <div class="hint">Jumlah pertemuan yang tercatat per guru × mapel × rombel selama semester terpilih — bahan bukti keterlaksanaan pembelajaran saat akreditasi.</div>
      <div id="aj-ktl"></div>
    </div>`;
  renderVerifBulan(tgl.slice(0, 7));
  try {
    let list = await jurnalByTanggal(tgl);
    if (guruF) list = list.filter(j => j.guruId === guruF);
    list.sort((a, b) => (a.guruNama || '').localeCompare(b.guruNama || '', 'id'));
    document.getElementById('aj-list').innerHTML = list.length
      ? list.map(j => jurnalItemHTML(j, true)).join('')
      : `<div class="empty">Tidak ada jurnal pada tanggal ini.</div>`;
  } catch (e) {
    console.error(e);
    document.getElementById('aj-list').innerHTML = `<div class="empty">Gagal memuat data.</div>`;
  }
}
// ── Verifikasi bulanan (kepala madrasah / admin) ──
async function renderVerifBulan(ym) {
  const box = document.getElementById('aj-verif');
  try {
    const [list, vsnap] = await Promise.all([
      jurnalByRange(ym + '-01', ym + '-31'),
      getDocs(query(collection(fs, 'jm_verif'), where('ym', '==', ym))),
    ]);
    const verif = Object.fromEntries(vsnap.docs.map(d => [d.data().guruId, d.data()]));
    const rows = guruList.map(g => {
      const milik = list.filter(j => j.guruId === g.id);
      return { g, n: milik.length, telat: milik.filter(j => hariTerlambat(j)).length, v: verif[g.id] };
    });
    const belum = rows.filter(r => r.n && !r.v).length;
    box.innerHTML = `
      <div class="section-title" style="justify-content:space-between">
        <span>${ico('check-square',15)} Verifikasi Jurnal ${esc(namaBulan(ym))}</span>
        ${belum ? `<button class="btn-ghost" onclick="verifikasiSemua('${ym}')">${ico('check',13)} Verifikasi semua (${belum})</button>` : ''}
      </div>
      <div class="hint" style="margin-bottom:8px">Jurnal yang sudah diverifikasi <b>terkunci</b>: guru tidak bisa lagi mengubah, menambah, atau menghapus jurnal pada bulan itu. Buka kunci bila perlu koreksi. Kolom <b>Terlambat</b> = jurnal yang diisi lebih dari 3 hari setelah tanggal mengajar.</div>
      ${guruList.length ? `<div class="table-wrap"><table class="tbl">
        <tr><th>Guru</th><th class="num">Pertemuan</th><th class="num">Terlambat</th><th>Status</th><th></th></tr>
        ${rows.map(r => `<tr>
          <td>${esc(r.g.nama)}</td>
          <td class="num">${r.n}</td>
          <td class="num" style="color:${r.telat ? '#a86870' : ''};font-weight:${r.telat ? 800 : 400}">${r.telat || '–'}</td>
          <td>${r.v ? `<span style="color:#5a9b86;font-weight:800">Terverifikasi ${esc(dk(new Date(r.v.at)))}</span>` : r.n ? 'Belum' : '<span class="hint">Tidak ada jurnal</span>'}</td>
          <td>${r.v
            ? `<button class="btn-ghost" onclick="bukaKunciVerif('${r.g.id}','${ym}')">Buka kunci</button>`
            : r.n ? `<button class="btn-ghost" onclick="verifikasiBulan('${r.g.id}','${ym}')">${ico('check',13)} Verifikasi</button>` : ''}</td>
        </tr>`).join('')}
      </table></div>` : '<div class="empty">Belum ada data guru.</div>'}`;
  } catch (e) {
    console.error(e);
    box.innerHTML = `<div class="empty">Gagal memuat status verifikasi.</div>`;
  }
}

async function tulisVerif(guruIds, ym) {
  const at = Date.now();
  for (const guruId of guruIds) await setDoc(doc(fs, 'jm_verif', `${guruId}_${ym}`), { guruId, ym, at });
}

function verifikasiBulan(guruId, ym) {
  const g = guruList.find(x => x.id === guruId);
  confirmAction('Verifikasi Jurnal', `Tandai jurnal <b>${esc(g?.nama || '')}</b> bulan <b>${esc(namaBulan(ym))}</b> sudah diperiksa? Setelah itu jurnal bulan tersebut terkunci.`, async () => {
    showLoading('Menyimpan verifikasi...');
    try { await tulisVerif([guruId], ym); showToast('Jurnal terverifikasi & terkunci.'); renderVerifBulan(ym); }
    catch (e) { console.error(e); showToast('Gagal menyimpan verifikasi.', false); }
    hideLoading();
  });
}

function verifikasiSemua(ym) {
  confirmAction('Verifikasi Semua', `Verifikasi & kunci jurnal <b>${esc(namaBulan(ym))}</b> untuk semua guru yang sudah mengisi?`, async () => {
    showLoading('Menyimpan verifikasi...');
    try {
      const list = await jurnalByRange(ym + '-01', ym + '-31');
      const vsnap = await getDocs(query(collection(fs, 'jm_verif'), where('ym', '==', ym)));
      const sudah = new Set(vsnap.docs.map(d => d.data().guruId));
      const ids = [...new Set(list.map(j => j.guruId))].filter(id => !sudah.has(id) && guruList.some(g => g.id === id));
      await tulisVerif(ids, ym);
      showToast(`${ids.length} guru terverifikasi.`);
      renderVerifBulan(ym);
    } catch (e) { console.error(e); showToast('Gagal menyimpan verifikasi.', false); }
    hideLoading();
  });
}

function bukaKunciVerif(guruId, ym) {
  const g = guruList.find(x => x.id === guruId);
  confirmAction('Buka Kunci', `Buka kunci jurnal <b>${esc(g?.nama || '')}</b> bulan <b>${esc(namaBulan(ym))}</b>? Guru bisa kembali mengubahnya; verifikasi perlu diulang setelah koreksi.`, async () => {
    showLoading('Membuka kunci...');
    try { await deleteDoc(doc(fs, 'jm_verif', `${guruId}_${ym}`)); showToast('Kunci dibuka.'); renderVerifBulan(ym); }
    catch (e) { console.error(e); showToast('Gagal membuka kunci.', false); }
    hideLoading();
  });
}

// ── Keterlaksanaan semester ──
// Satu baris per guru × mapel × rombel; pertemuan kelas gabungan dihitung
// pada tiap rombelnya. Guru yang belum punya jurnal tetap tampil (0).
async function hitungKeterlaksanaan() {
  const { mulai, akhir } = semesterBerjalan();
  const list = await jurnalByRange(mulai, akhir);
  const peta = new Map();
  for (const j of list) for (const r of (rombelDoc(j).length ? rombelDoc(j) : [j.rombel || '-'])) {
    const k = `${j.guruId}|${j.mapel}|${r}`;
    if (!peta.has(k)) peta.set(k, { guruId: j.guruId, guru: j.guruNama || namaGuru(j.guruId), mapel: j.mapel, rombel: r, n: 0, telat: 0, terakhir: '' });
    const x = peta.get(k);
    x.n++;
    if (hariTerlambat(j)) x.telat++;
    if ((j.tanggal || '') > x.terakhir) x.terakhir = j.tanggal;
  }
  const rows = [...peta.values()];
  for (const g of guruList) if (!rows.some(r => r.guruId === g.id))
    rows.push({ guruId: g.id, guru: g.nama, mapel: (g.mapel || []).join(', ') || '-', rombel: '-', n: 0, telat: 0, terakhir: '' });
  return rows.sort((a, b) => a.guru.localeCompare(b.guru, 'id') || String(a.mapel).localeCompare(String(b.mapel), 'id') || cmpRombel(a.rombel, b.rombel));
}

async function renderKeterlaksanaan() {
  const box = document.getElementById('aj-ktl');
  box.innerHTML = `<div class="empty">Memuat...</div>`;
  try {
    const rows = await hitungKeterlaksanaan();
    box.innerHTML = `<div class="table-wrap" style="margin-top:8px"><table class="tbl">
      <tr><th>Guru</th><th>Mapel</th><th>Rombel</th><th class="num">Pertemuan</th><th class="num">Terlambat</th><th>Terakhir</th></tr>
      ${rows.map(r => `<tr>
        <td>${esc(r.guru)}</td><td>${esc(r.mapel)}</td><td>${esc(r.rombel)}</td>
        <td class="num" style="font-weight:800;color:${r.n ? '' : '#a86870'}">${r.n}</td>
        <td class="num">${r.telat || '–'}</td>
        <td>${r.terakhir ? esc(fmtTanggal(r.terakhir)) : '<span class="hint">belum ada jurnal</span>'}</td>
      </tr>`).join('')}
    </table></div>`;
  } catch (e) { console.error(e); box.innerHTML = `<div class="empty">Gagal memuat data.</div>`; }
}

async function exportKeterlaksanaan() {
  showLoading('Menyiapkan ekspor...');
  try {
    const [XLSX, rows] = await Promise.all([ensureXLSX(), hitungKeterlaksanaan()]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.map((r, i) => ({
      No: i + 1, Guru: r.guru, Mapel: r.mapel, Rombel: r.rombel,
      'Jumlah Pertemuan': r.n, 'Diisi Terlambat': r.telat, 'Pertemuan Terakhir': r.terakhir,
    }))), 'Keterlaksanaan');
    xlsxDownload(wb, `keterlaksanaan_${smtLihat().semester}_${smtLihat().tp.replace('/', '-')}.xlsx`);
  } catch (e) { console.error(e); showToast('Gagal ekspor.', false); }
  hideLoading();
}

function aJurnalTgl(v) { document.getElementById('page-a-jurnal').dataset.tgl = v; renderAJurnal(); }
function aJurnalGuru(v) { document.getElementById('page-a-jurnal').dataset.guru = v; renderAJurnal(); }

async function exportJurnalBulan() {
  const tgl = document.getElementById('page-a-jurnal').dataset.tgl || dk();
  const ym = tgl.slice(0, 7);
  showLoading('Menyiapkan ekspor...');
  try {
    const XLSX = await ensureXLSX();
    const list = await jurnalByRange(ym + '-01', ym + '-31');
    if (!list.length) { hideLoading(); showToast('Tidak ada jurnal pada bulan ini.', false); return; }
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(barisExcelJurnal(list)), 'Jurnal ' + ym);
    xlsxDownload(wb, `jurnal_mengajar_${ym}.xlsx`);
  } catch (e) { console.error(e); showToast('Gagal ekspor.', false); }
  hideLoading();
}

function barisExcelJurnal(list) {
  const kbcLabel = k => KBC_VALUES.find(v => v.key === k)?.label || k;
  // Satu pertemuan kelas gabungan menjadi satu baris per rombel, dengan
  // kehadiran masing-masing — pengisian sekali, laporan tetap terpisah.
  const rows = list.flatMap(j => {
    const rombel = rombelDoc(j);
    const rekapR = j.rekapRombel || rekapPerRombel(j.absen, rombel);
    const isi = {
      Mapel: j.mapel, Materi: j.materi, 'Tujuan Pembelajaran': j.tujuan || '',
      Kegiatan: j.kegiatan || '', Metode: j.metode || '', Asesmen: j.asesmen || '',
      'Tindak Lanjut': j.tindakLanjut || '',
      'Nilai KBC': (j.kbc || []).map(kbcLabel).join(', '), 'Penerapan KBC': j.kbcCatatan || '',
      Refleksi: j.refleksi || '',
    };
    return (rombel.length ? rombel : ['']).map(r => {
      const k = (rombel.length > 1 ? rekapR[r] : j.rekap) || {};
      return {
        Tanggal: j.tanggal, 'Jam ke': j.jamKe || '', Guru: j.guruNama,
        Rombel: r || j.rombel || '',
        'Kelas Pengisian': rombel.length > 1 ? j.rombel : '',
        ...isi,
        Hadir: k.H ?? 0, Sakit: k.S ?? 0, Izin: k.I ?? 0, Alpa: k.A ?? 0,
        'Diisi Pada': j.createdAt ? dk(new Date(j.createdAt)) : '',
        'Terlambat (hari)': hariTerlambat(j) || '',
      };
    });
  }).sort((a, b) => a.Tanggal.localeCompare(b.Tanggal)
    || String(a.Guru).localeCompare(String(b.Guru), 'id')
    || cmpRombel(a.Rombel, b.Rombel));
  return rows;
}

// ═══════════════════ EKSPOR SELURUH DATA JURNAL ═══════════════════
// Guru: seluruh jurnal miliknya. Admin: seluruh jurnal guru-guru terpilih.
// PDF memuat satu bagian (kop + tabel + tanda tangan) per guru.
// periode 'semester' = semester berjalan (laporan akreditasi), 'semua' = seluruh data.
async function eksporSemuaJurnal(gurus, format, periode = 'semua') {
  if (!gurus.length) { showToast('Pilih minimal satu guru.', false); return false; }
  showLoading(format === 'pdf' ? 'Menyiapkan PDF...' : 'Menyiapkan ekspor...');
  try {
    const { mulai, akhir } = periode === 'semester' ? semesterBerjalan() : { mulai: '', akhir: '\uffff' };
    const dalam = j => (j.tanggal || '') >= mulai && (j.tanggal || '') <= akhir;
    const bagian = (await Promise.all(gurus.map(async guru => ({ guru, list: (await jurnalByGuru(guru.id)).filter(dalam) }))))
      .filter(b => b.list.length);
    const total = bagian.reduce((a, b) => a + b.list.length, 0);
    if (!total) { hideLoading(); showToast('Belum ada jurnal tercatat pada periode ini.', false); return false; }
    const nama = gurus.length === 1 ? gurus[0].nama : `${gurus.length}_guru`;
    const akhiran = periode === 'semester' ? `${smtLihat().semester}_${smtLihat().tp.replace('/', '-')}` : 'semua';
    if (format === 'pdf') {
      const pdf = await buildJurnalPDF({ sekolah, periode: periode === 'semester' ? labelSemester() : 'Seluruh Data', bagian });
      pdfDownload(pdf, namaFilePDF(nama, akhiran));
    } else {
      const XLSX = await ensureXLSX();
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(barisExcelJurnal(bagian.flatMap(b => b.list))), 'Jurnal');
      xlsxDownload(wb, namaFilePDF(nama, akhiran).replace(/\.pdf$/, '.xlsx'));
    }
    showToast(`${total} jurnal dari ${bagian.length} guru diekspor.`);
    hideLoading();
    return true;
  } catch (e) {
    console.error(e);
    showToast('Gagal ekspor. Periksa koneksi internet.', false);
  }
  hideLoading();
  return false;
}

function exportSemuaRiwayat(format, periode) { return eksporSemuaJurnal([currentUser], format, periode); }

let esGuru = new Set();
function openModalEksporSemua() {
  const f = document.getElementById('page-a-jurnal').dataset.guru;
  esGuru = new Set(f ? [f] : guruList.map(g => g.id));
  renderEsGuru();
  openModal('modal-ekspor-semua');
}
function renderEsGuru() {
  document.getElementById('es-guru').innerHTML = guruList.length
    ? guruList.map(g => `<div class="chip ${esGuru.has(g.id) ? 'on' : ''}" onclick="esToggleGuru('${g.id}')">${esc(g.nama)}</div>`).join('')
    : '<span class="hint">Belum ada data guru.</span>';
  document.getElementById('es-info').textContent = `${esGuru.size} dari ${guruList.length} guru dipilih.`;
}
function esToggleGuru(id) { esGuru.has(id) ? esGuru.delete(id) : esGuru.add(id); renderEsGuru(); }
function esPilihSemua() {
  esGuru = esGuru.size === guruList.length ? new Set() : new Set(guruList.map(g => g.id));
  renderEsGuru();
}
async function unduhEksporSemua(format) {
  const periode = document.getElementById('es-periode').value;
  if (await eksporSemuaJurnal(guruList.filter(g => esGuru.has(g.id)), format, periode)) closeModal('modal-ekspor-semua');
}

// ═══════════════════ EKSPOR PDF: JURNAL BULANAN PER GURU ═══════════════════
// Dipakai dua sisi: guru mencetak jurnalnya sendiri dari Jurnal → Riwayat, admin
// mencetak jurnal guru mana pun dari menu Monitor Jurnal.

async function exportPdfJurnalBulanan(guru, ym, fetchList) {
  showLoading('Menyiapkan PDF...');
  try {
    const list = await fetchList();
    if (!list.length) {
      hideLoading();
      showToast(`Tidak ada jurnal pada ${namaBulan(ym)}.`, false);
      return;
    }
    const verif = await getVerif(guru.id, ym);
    const pdf = await buildJurnalBulananPDF({ sekolah, guru, ym, list, verif });
    pdfDownload(pdf, namaFilePDF(guru.nama, ym));
    showToast(`PDF ${list.length} pertemuan berhasil dibuat.`);
  } catch (e) {
    console.error(e);
    showToast('Gagal membuat PDF. Periksa koneksi internet.', false);
  }
  hideLoading();
}

// Guru: jurnal miliknya sendiri, bulan yang sedang dipilih di Jurnal → Riwayat.
function exportPdfRiwayat() {
  const ym = document.getElementById('page-g-riwayat').dataset.bulan || dk().slice(0, 7);
  return exportPdfJurnalBulanan(currentUser, ym, async () =>
    (await jurnalByGuru(currentUser.id)).filter(j => (j.tanggal || '').startsWith(ym)));
}

// Admin: mengikuti filter guru & bulan (dari tanggal) di menu Monitor Jurnal.
function exportPdfJurnalGuru() {
  const el = document.getElementById('page-a-jurnal');
  const guruId = el.dataset.guru || '';
  if (!guruId) { showToast('Pilih guru terlebih dahulu untuk ekspor PDF.', false); return; }
  const guru = guruList.find(g => g.id === guruId);
  if (!guru) { showToast('Data guru tidak ditemukan.', false); return; }
  const ym = (el.dataset.tgl || dk()).slice(0, 7);
  return exportPdfJurnalBulanan(guru, ym, async () =>
    (await jurnalByRange(ym + '-01', ym + '-31')).filter(j => j.guruId === guruId));
}

// ═══════════════════ ADMIN: FORMULIR CETAK (ISIAN MANUAL) ═══════════════════
// Untuk guru yang tidak bisa online: cetak sekali di awal semester, isi tangan,
// lalu disalin ke aplikasi saat ada koneksi. Identitas guru & mapel dikosongkan
// supaya satu berkas cukup difotokopi untuk semua guru; nama siswa tetap
// tercetak karena itulah bagian yang paling repot ditulis ulang.
let mfRombel = new Set();

function openModalFormulir() {
  mfRombel = new Set(rombelListSiswa());
  renderMfRombel();
  openModal('modal-formulir');
}

function renderMfRombel() {
  const daftar = rombelListSiswa();
  document.getElementById('mf-rombel').innerHTML = daftar.length
    ? daftar.map(r => `<div class="chip ${mfRombel.has(r) ? 'on' : ''}" onclick="mfToggleRombel('${escArg(r)}')">
        ${esc(r)} <span class="hint">${siswaByRombel(r).length}</span></div>`).join('')
    : '<span class="hint">Belum ada rombel.</span>';
  const total = [...mfRombel].reduce((a, r) => a + siswaByRombel(r).length, 0);
  document.getElementById('mf-info').textContent = mfRombel.size
    ? `${mfRombel.size} lembar daftar hadir · ${total} nama siswa tercetak.`
    : 'Tidak ada rombel dipilih — berkas hanya berisi lembar jurnal kosong.';
}

function mfToggleRombel(r) {
  mfRombel.has(r) ? mfRombel.delete(r) : mfRombel.add(r);
  renderMfRombel();
}

async function unduhFormulirPDF() {
  const jepit = (id, min, max, fallback) => {
    const v = num(document.getElementById(id).value);
    return v === null ? fallback : Math.min(max, Math.max(min, Math.round(v)));
  };
  const halamanJurnal = jepit('mf-halaman', 1, 30, 6);
  const kolomPertemuan = jepit('mf-kolom', 4, 30, 20);
  showLoading('Menyiapkan formulir...');
  try {
    const rombel = rombelListSiswa()
      .filter(r => mfRombel.has(r))
      .map(r => ({ rombel: r, siswa: urutkanSiswa(siswaByRombel(r), sekolah.urutSiswa) }));
    const pdf = await buildFormulirPDF({ sekolah, halamanJurnal, kolomPertemuan, rombel });
    pdfDownload(pdf, namaFileFormulir(sekolah));
    closeModal('modal-formulir');
    showToast('Formulir cetak berhasil dibuat.');
  } catch (e) {
    console.error(e);
    showToast('Gagal membuat formulir. Periksa koneksi internet.', false);
  }
  hideLoading();
}

// ═══════════════════ REKAP ABSENSI (guru & admin) ═══════════════════
// page-a-rekap menampung dua tampilan: rekap absensi (sub-tab Jurnal) dan
// rekap nilai/ekspor RDM (menu Nilai). Pilihannya di dataset.tab (lihat aNav).
function renderARekap() {
  const el = document.getElementById('page-a-rekap');
  el.innerHTML = `<div id="a-rekap-body"></div>`;
  if (el.dataset.tab === 'nilai') renderARekapNilai();
  else renderRekapPage('page-a-rekap', false, 'a-rekap-body');
}

// State filter dibaca dari elemen pageId (yang tetap ada saat tab berganti),
// sedangkan HTML ditulis ke targetId.
function renderRekapPage(pageId, guruOnly, targetId = pageId) {
  const el = document.getElementById(pageId);
  const ym = el.dataset.ym || dk().slice(0, 7);
  const rombel = el.dataset.rombel || '';
  const mapel = el.dataset.mapel || '';
  const mapelOpts = guruOnly && currentUser.mapel?.length ? currentUser.mapel : sekolah.mapel;
  document.getElementById(targetId).innerHTML = `
    <div class="card">
      <div class="section-title" style="justify-content:space-between">
        <span>${ico('chart',15)} Rekap Absensi Siswa</span>
        <button class="btn-ghost" onclick="exportRekap('${pageId}',${guruOnly})">${ico('download',13)} Ekspor</button>
      </div>
      <div class="filter-row">
        <input class="input" type="month" value="${ym}" onchange="rekapSet('${pageId}','ym',this.value,${guruOnly})"/>
        <select class="input" onchange="rekapSet('${pageId}','rombel',this.value,${guruOnly})">
          <option value="">— pilih rombel —</option>
          ${rombelListSiswa().map(r => `<option value="${esc(r)}" ${r === rombel ? 'selected' : ''}>${esc(r)}</option>`).join('')}
        </select>
        <select class="input" onchange="rekapSet('${pageId}','mapel',this.value,${guruOnly})">
          <option value="">Semua mapel</option>
          ${mapelOpts.map(m => `<option value="${esc(m)}" ${m === mapel ? 'selected' : ''}>${esc(m)}</option>`).join('')}
        </select>
      </div>
      <div id="${pageId}-tbl">${rombel ? '<div class="empty">Memuat...</div>' : '<div class="empty">Pilih rombel untuk melihat rekap.</div>'}</div>
    </div>`;
  if (rombel) buildRekapTable(pageId, guruOnly);
}
function rekapSet(pageId, key, val, guruOnly) {
  document.getElementById(pageId).dataset[key] = val;
  if (pageId === 'page-a-rekap') renderARekap();
  else renderRekapPage(pageId, guruOnly);
}

async function hitungRekapData(pageId, guruOnly) {
  const el = document.getElementById(pageId);
  const ym = el.dataset.ym || dk().slice(0, 7);
  const rombel = el.dataset.rombel;
  const mapel = el.dataset.mapel || '';
  let list = await jurnalByRange(ym + '-01', ym + '-31');
  // Jurnal kelas gabungan (mis. 7A+7B) ikut terhitung pada rekap tiap
  // rombelnya; statistik di bawah hanya menghitung siswa rombel ini.
  list = list.filter(j => docPunyaRombel(j, rombel));
  if (mapel) list = list.filter(j => j.mapel === mapel);
  if (guruOnly) list = list.filter(j => j.guruId === currentUser.id);
  // Siswa yang keluar di tengah bulan tetap ditampilkan bila absensinya sudah
  // terlanjur tercatat pada periode ini — ditaruh di bawah dengan penanda
  // status, agar rekap bulan berjalan tidak kehilangan angka.
  const tercatat = new Set(list.flatMap(j => Object.keys(j.absen || {})));
  const keluar = siswaByRombelSemua(rombel).filter(s => !siswaAktif(s) && tercatat.has(s.id));
  const siswa = [...siswaByRombel(rombel), ...keluar];
  const stat = Object.fromEntries(siswa.map(s => [s.id, { H: 0, S: 0, I: 0, A: 0 }]));
  for (const j of list) for (const [sid, st] of Object.entries(j.absen || {}))
    if (stat[sid] && stat[sid][st] !== undefined) stat[sid][st]++;
  return { ym, rombel, mapel, pertemuan: list.length, siswa, stat };
}

async function buildRekapTable(pageId, guruOnly) {
  const target = document.getElementById(pageId + '-tbl');
  try {
    const { pertemuan, siswa, stat } = await hitungRekapData(pageId, guruOnly);
    if (!siswa.length) { target.innerHTML = '<div class="empty">Belum ada data siswa untuk rombel ini.</div>'; return; }
    if (!pertemuan) { target.innerHTML = '<div class="empty">Belum ada jurnal (pertemuan) yang cocok dengan filter ini.</div>'; return; }
    target.innerHTML = `
      <div class="hint" style="margin-bottom:8px">Jumlah pertemuan tercatat: <b>${pertemuan}</b></div>
      <div class="table-wrap"><table class="tbl">
        <tr><th>#</th><th>Nama</th><th class="num">H</th><th class="num">S</th><th class="num">I</th><th class="num">A</th><th class="num">% Hadir</th></tr>
        ${siswa.map((s, i) => {
          const t = stat[s.id]; const tot = t.H + t.S + t.I + t.A;
          const pct = tot ? Math.round(t.H / tot * 100) : 0;
          return `<tr><td>${i + 1}</td><td>${esc(s.nama)} ${badgeStatus(s)}</td>
            <td class="num" style="color:#5a9b86;font-weight:800">${t.H}</td>
            <td class="num" style="color:#a8874d">${t.S}</td>
            <td class="num" style="color:#5a8aaa">${t.I}</td>
            <td class="num" style="color:#a86870;font-weight:800">${t.A}</td>
            <td class="num" style="font-weight:800;color:${pct >= 90 ? '#5a9b86' : pct >= 75 ? '#a8874d' : '#a86870'}">${pct}%</td></tr>`;
        }).join('')}
      </table></div>`;
  } catch (e) { console.error(e); target.innerHTML = '<div class="empty">Gagal memuat rekap.</div>'; }
}

async function exportRekap(pageId, guruOnly) {
  const el = document.getElementById(pageId);
  if (!el.dataset.rombel) { showToast('Pilih rombel terlebih dahulu.', false); return; }
  showLoading('Menyiapkan ekspor...');
  try {
    const XLSX = await ensureXLSX();
    const { ym, rombel, mapel, pertemuan, siswa, stat } = await hitungRekapData(pageId, guruOnly);
    const rows = siswa.map((s, i) => {
      const t = stat[s.id]; const tot = t.H + t.S + t.I + t.A;
      return {
        No: i + 1, Nama: s.nama, NISN: s.nisn || '', Rombel: s.rombel,
        Status: SISWA_STATUS_MAP[statusSiswa(s)].label,
        Hadir: t.H, Sakit: t.S, Izin: t.I, Alpa: t.A,
        '% Hadir': tot ? Math.round(t.H / tot * 100) + '%' : '-',
      };
    });
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `Rekap ${rombel}`);
    xlsxDownload(wb, `rekap_absensi_${rombel}_${ym}${mapel ? '_' + mapel.replace(/\W+/g, '') : ''}.xlsx`);
    showToast(`Rekap ${pertemuan} pertemuan diekspor.`);
  } catch (e) { console.error(e); showToast('Gagal ekspor.', false); }
  hideLoading();
}

// ═══════════════════ ADMIN: REKAP NILAI ═══════════════════
// Admin memakai seluruh dokumen jm_nilai (semua guru), sedangkan menu Nilai
// guru hanya memuat miliknya sendiri.

async function loadNilaiSemua() {
  const snap = await getDocs(qNilaiAktif());
  nilaiSemua = snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

// Hanya TP & semester yang sedang berjalan — sama dengan cakupan menu guru.
function nilaiAktif() {
  const { tp, semester } = smtLihat();
  return nilaiSemua.filter(n => n.tahunPelajaran === tp && n.semester === semester);
}

function namaGuru(guruId) {
  return guruList.find(g => g.id === guruId)?.nama || '(guru sudah dihapus)';
}

// Satu baris per kombinasi guru × mapel × rombel. Penilaian kelas gabungan
// (7A+7B) dihitung pada baris kedua rombelnya, masing-masing hanya dengan
// siswa rombel itu — pengisian sekali, pemantauan tetap per rombel.
function rekapKelengkapan() {
  const peta = new Map();
  for (const n of nilaiAktif()) {
    for (const rombel of rombelDoc(n)) {
      const k = `${n.guruId}|${n.mapel}|${rombel}`;
      if (!peta.has(k)) {
        peta.set(k, {
          kunci: k, guruId: n.guruId, mapel: n.mapel, rombel,
          formatif: 0, sumatif: 0, sas: 0, terisi: 0, sel: 0,
        });
      }
      const r = peta.get(k);
      if (r[n.jenis] !== undefined) r[n.jenis]++;
      const anggota = anggotaRombel(rombel);
      r.sel += anggota.length;
      r.terisi += anggota.filter(s => num(n.nilai?.[s.id]) !== null).length;
    }
  }
  return [...peta.values()]
    .map(r => ({ ...r, guru: namaGuru(r.guruId), persen: r.sel ? Math.round(r.terisi / r.sel * 100) : 0 }))
    .sort((a, b) => a.guru.localeCompare(b.guru, 'id')
      || cmpRombel(a.rombel, b.rombel)
      || a.mapel.localeCompare(b.mapel, 'id'));
}

// Leger satu rombel lintas mapel: NA tiap mapel per siswa. Dihitung dengan
// hitungLeger yang sama dengan menu guru, sehingga angkanya pasti sama.
function legerRombel(rombel) {
  const list = nilaiAktif().filter(n => docPunyaRombel(n, rombel));
  const mapelSet = [...new Set(list.map(n => n.mapel))].sort((a, b) => a.localeCompare(b, 'id'));
  const siswa = urutkanSiswa(anggotaRombel(rombel), sekolah.urutSiswa);
  const per = Object.fromEntries(mapelSet.map(m => [m, hitungLeger(kelasSatu(rombel), m, list).baris]));
  const baris = siswa.map((s, i) => ({
    s, na: Object.fromEntries(mapelSet.map(m => [m, bulat(per[m][i]?.na)])),
  }));
  return { mapelSet, siswa, baris };
}

// ── EKSPOR RDM (admin) ──
// Admin yang menginput ke RDM: satu lembar per mapel berisi seluruh kolom
// penilaian + NA + predikat + deskripsi, urutan siswa sama dengan template RDM.
function barisRDM(rombel, mapel, sumber) {
  const { grup, baris } = hitungLeger(kelasSatu(rombel), mapel, sumber);
  const kolom = NILAI_JENIS.flatMap(j => (grup[j.key] || []).map(k => ({ k, judul: `${j.sheet}: ${k.nama}` })));
  const dipakai = new Set();
  for (const c of kolom) { let l = c.judul, n = 2; while (dipakai.has(l)) l = `${c.judul} (${n++})`; dipakai.add(l); c.judul = l; }
  return baris.map((r, i) => {
    const o = { No: i + 1, NISN: r.s.nisn || '', Nama: r.s.nama };
    for (const c of kolom) o[c.judul] = num(c.k.nilai?.[r.s.id]) ?? '';
    return { ...o, 'Nilai Akhir': bulat(r.na) ?? '', Predikat: r.predikat?.label || '', Deskripsi: r.deskripsi };
  });
}

function namaSheetUnik(wb, dasar) {
  const bersih = dasar.replace(/[\\/?*[\]:]/g, ' ').trim();
  let n = bersih.slice(0, 31), i = 2;
  while (wb.SheetNames.includes(n)) { const suf = ` (${i++})`; n = bersih.slice(0, 31 - suf.length) + suf; }
  return n;
}

// Mapel × rombel yang nilainya diisi lebih dari satu guru: kolomnya digabung
// di ekspor — tampilkan peringatan agar admin mengecek sebelum input RDM.
function nilaiGandaGuru() {
  const peta = new Map();
  for (const n of nilaiAktif()) for (const r of rombelDoc(n)) {
    const k = `${n.mapel} · ${r}`;
    if (!peta.has(k)) peta.set(k, new Set());
    peta.get(k).add(n.guruId);
  }
  return [...peta.entries()].filter(([, g]) => g.size > 1)
    .map(([k, g]) => `${k} (${[...g].map(namaGuru).join(', ')})`);
}

async function exportRDM() {
  const el = document.getElementById('page-a-rekap');
  const pilihRombel = el.dataset.xrombel || '';
  const pilihMapel = el.dataset.xmapel || '';
  const daftarRombel = pilihRombel ? [pilihRombel] : rombelListSiswa();
  showLoading('Menyiapkan ekspor RDM...');
  try {
    const XLSX = await ensureXLSX();
    const wb = XLSX.utils.book_new();
    for (const rombel of daftarRombel) {
      const list = nilaiAktif().filter(n => docPunyaRombel(n, rombel));
      const mapelSet = [...new Set(list.map(n => n.mapel))]
        .filter(m => !pilihMapel || m === pilihMapel).sort((a, b) => a.localeCompare(b, 'id'));
      for (const m of mapelSet) {
        const rows = barisRDM(rombel, m, list);
        if (!rows.length) continue;
        const ws = XLSX.utils.json_to_sheet(rows);
        XLSX.utils.book_append_sheet(wb, ws, namaSheetUnik(wb, pilihRombel ? m : `${rombel} ${m}`));
      }
    }
    if (!wb.SheetNames.length) { hideLoading(); showToast('Belum ada nilai untuk pilihan ini.', false); return; }
    const bagian = [pilihRombel || 'semua-rombel', pilihMapel ? pilihMapel.replace(/\W+/g, '') : 'semua-mapel'];
    xlsxDownload(wb, `RDM_${bagian.join('_')}_${smtLihat().semester}_${smtLihat().tp.replace('/', '-')}.xlsx`);
    showToast(`${wb.SheetNames.length} lembar mapel diekspor.`);
  } catch (e) { console.error(e); showToast('Gagal ekspor.', false); }
  hideLoading();
}

function blokEksporRDM() {
  const el = document.getElementById('page-a-rekap');
  const xr = el.dataset.xrombel || '', xm = el.dataset.xmapel || '';
  const ganda = nilaiGandaGuru();
  return `
    <div class="card card-sage">
      <div class="section-title">${ico('download', 15)} Ekspor untuk Input RDM</div>
      <div class="hint" style="margin-bottom:8px">
        Satu lembar Excel per mapel: No, NISN, Nama, setiap kolom penilaian
        (Formatif, Sumatif LM, SAS), Nilai Akhir, Predikat, dan Deskripsi —
        urutan siswa mengikuti Setelan (${esc(URUT_SISWA.find(u => u.key === sekolah.urutSiswa)?.label || 'Nama')}).
        Salin kolomnya ke template RDM.
      </div>
      <div class="filter-row">
        <select class="input" onchange="rekapSet('page-a-rekap','xrombel',this.value,false)">
          <option value="">Semua rombel</option>
          ${rombelListSiswa().map(r => `<option value="${esc(r)}" ${r === xr ? 'selected' : ''}>${esc(r)}</option>`).join('')}
        </select>
        <select class="input" onchange="rekapSet('page-a-rekap','xmapel',this.value,false)">
          <option value="">Semua mapel</option>
          ${(sekolah.mapel || []).map(m => `<option value="${esc(m)}" ${m === xm ? 'selected' : ''}>${esc(m)}</option>`).join('')}
        </select>
      </div>
      ${ganda.length ? `<div class="hint" style="color:#a86870;margin-bottom:8px">
        Dinilai lebih dari satu guru (kolomnya digabung): ${ganda.map(esc).join('; ')}.</div>` : ''}
      <button class="btn btn-sage" style="width:100%" onclick="exportRDM()">${ico('download', 14)} Unduh Excel RDM</button>
    </div>`;
}

async function renderARekapNilai() {
  const el = document.getElementById('page-a-rekap');
  const body = document.getElementById('a-rekap-body');
  if (!nilaiSemuaLoaded) {
    body.innerHTML = `<div class="empty">Memuat data nilai...</div>`;
    try { await loadNilaiSemua(); nilaiSemuaLoaded = true; }
    catch (e) { console.error(e); body.innerHTML = `<div class="empty">Gagal memuat data nilai.</div>`; return; }
  }
  if (el.dataset.detail) { renderDetailNilai(el.dataset.detail); return; }

  const rows = rekapKelengkapan();
  const rombel = el.dataset.nrombel || '';
  body.innerHTML = `<div class="card card-sage" style="padding:12px 14px">
      <div class="section-title" style="margin-bottom:6px">${ico('calendar', 15)} Semester</div>
      ${pilihSemesterHTML('anilai')}${bannerArsip('anilai')}</div>` + blokEksporRDM() + `
    <div class="card">
      <div class="section-title" style="justify-content:space-between">
        <span>${ico('clipboard', 15)} Kelengkapan Penilaian</span>
        <button class="btn-ghost" onclick="exportRekapNilai()">${ico('download', 13)} Ekspor Excel</button>
      </div>
      <div class="hint" style="margin-bottom:8px">
        ${esc(labelSemester())}.
        Ketuk satu baris untuk melihat rincian nilainya. Kolom SAS bertanda merah
        berarti Sumatif Akhir Semester belum dibuat.
      </div>
      ${rows.length ? `<div class="table-wrap"><table class="tbl">
        <tr><th>Guru</th><th>Rombel</th><th>Mapel</th><th class="num">F</th><th class="num">SLM</th>
            <th class="num">SAS</th><th class="num">Terisi</th></tr>
        ${rows.map(r => `<tr style="cursor:pointer" onclick="bukaDetailNilai('${escArg(r.kunci)}')">
          <td>${esc(r.guru)}</td>
          <td>${esc(r.rombel)}</td>
          <td>${esc(r.mapel)}</td>
          <td class="num">${r.formatif}</td>
          <td class="num">${r.sumatif}</td>
          <td class="num" style="font-weight:900;color:${r.sas ? '#5a9b86' : '#a86870'}">${r.sas || '–'}</td>
          <td class="num" style="font-weight:800;color:${r.persen >= 100 ? '#5a9b86' : r.persen >= 50 ? '#a8874d' : '#a86870'}">${r.persen}%</td>
        </tr>`).join('')}
      </table></div>` : '<div class="empty">Belum ada guru yang mengisi nilai pada semester ini.</div>'}
    </div>

    <div class="card">
      <div class="section-title">${ico('chart', 15)} Leger Nilai per Rombel</div>
      <div class="hint" style="margin-bottom:8px">
        Nilai Akhir tiap mapel untuk satu rombel — dipakai wali kelas dan kurikulum
        mencocokkan dengan RDM. Angka merah berarti di bawah batas tuntas KKTP mapel itu.
      </div>
      <div class="filter-row">
        <select class="input" onchange="rekapSet('page-a-rekap','nrombel',this.value,false)">
          <option value="">— pilih rombel —</option>
          ${rombelListSiswa().map(r => `<option value="${esc(r)}" ${r === rombel ? 'selected' : ''}>${esc(r)}</option>`).join('')}
        </select>
      </div>
      ${rombel ? blokLegerRombel(rombel) : '<div class="empty">Pilih rombel untuk melihat leger.</div>'}
    </div>`;
}

function blokLegerRombel(rombel) {
  const { mapelSet, baris } = legerRombel(rombel);
  if (!baris.length) return `<div class="empty">Belum ada data siswa untuk rombel ${esc(rombel)}.</div>`;
  if (!mapelSet.length) return `<div class="empty">Belum ada nilai yang diisi untuk rombel ini.</div>`;
  return `
    <div class="table-wrap"><table class="tbl">
      <tr><th>#</th><th>Nama</th>${mapelSet.map(m => `<th class="num">${esc(m)}</th>`).join('')}</tr>
      ${baris.map((r, i) => `<tr>
        <td>${i + 1}</td><td>${esc(r.s.nama)}</td>
        ${mapelSet.map(m => {
          const v = r.na[m];
          if (v === null || v === undefined) return '<td class="num" style="color:var(--muted)">–</td>';
          const tuntas = v >= kktpUntuk(m);
          return `<td class="num" style="font-weight:800;color:${tuntas ? '' : '#a86870'}">${v}</td>`;
        }).join('')}
      </tr>`).join('')}
    </table></div>`;
}

// Rincian nilai satu guru pada satu mapel & rombel — hanya baca.
function bukaDetailNilai(kunci) {
  document.getElementById('page-a-rekap').dataset.detail = kunci;
  renderARekap();
}
function tutupDetailNilai() {
  delete document.getElementById('page-a-rekap').dataset.detail;
  renderARekap();
}

function renderDetailNilai(kunci) {
  const body = document.getElementById('a-rekap-body');
  const [guruId, mapel, rombel] = kunci.split('|');
  const kolom = nilaiAktif()
    .filter(n => n.guruId === guruId && n.mapel === mapel && docPunyaRombel(n, rombel))
    .sort((a, b) => NILAI_JENIS.findIndex(j => j.key === a.jenis) - NILAI_JENIS.findIndex(j => j.key === b.jenis)
      || (a.urut || 0) - (b.urut || 0));
  const siswa = urutkanSiswa(anggotaRombel(rombel), sekolah.urutSiswa);
  body.innerHTML = `
    <div class="card card-sage">
      <div class="section-title" style="justify-content:space-between">
        <span>${ico('star', 15)} Rincian Nilai</span>
        <span style="display:flex;gap:6px;flex-wrap:wrap">
          <button class="btn-ghost" onclick="exportPdfDetailNilai('${escArg(kunci)}')">${ico('printer', 13)} PDF</button>
          <button class="btn-ghost" onclick="tutupDetailNilai()">${ico('chevron', 13)} Kembali</button>
        </span>
      </div>
      <div class="hint">
        <b>${esc(namaGuru(guruId))}</b> · ${esc(mapel)} · ${esc(rombel)} ·
        batas tuntas KKTP <b>${kktpUntuk(mapel)}</b>. Tampilan ini hanya baca —
        perubahan nilai tetap lewat akun guru yang bersangkutan.
      </div>
      ${kolom.length ? `<div class="hint" style="margin-top:8px">Salin satu kolom (urutan siswa sama dengan template RDM):</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
        ${kolom.map(k => `<button class="btn-ghost" onclick="salinDetailNilai('${escArg(kunci)}','${k.id}')">${ico('copy', 13)} ${esc(k.nama)}</button>`).join('')}
        <button class="btn-ghost" onclick="salinDetailNilai('${escArg(kunci)}','na')">${ico('copy', 13)} Nilai Akhir</button>
        <button class="btn-ghost" onclick="salinDetailNilai('${escArg(kunci)}','deskripsi')">${ico('copy', 13)} Deskripsi</button>
      </div>` : ''}
    </div>
    <div class="card">
      ${kolom.length ? `<div class="table-wrap"><table class="tbl">
        <tr><th>#</th><th>Nama</th>${kolom.map(k =>
          `<th class="num" title="${esc(NILAI_JENIS_MAP[k.jenis]?.label || '')}">${esc(k.nama)}</th>`).join('')}</tr>
        ${siswa.map((s, i) => `<tr>
          <td>${i + 1}</td><td>${esc(s.nama)}</td>
          ${kolom.map(k => {
            const v = num(k.nilai?.[s.id]);
            return v === null
              ? '<td class="num" style="color:var(--muted)">–</td>'
              : `<td class="num" style="font-weight:800;color:${v >= kktpUntuk(mapel) ? '' : '#a86870'}">${v}</td>`;
          }).join('')}
        </tr>`).join('')}
      </table></div>` : '<div class="empty">Belum ada penilaian.</div>'}
    </div>`;
}

// Salin satu kolom dari rincian admin: penilaian guru itu saja, ditambah
// NA & deskripsi yang dihitung dari penilaian guru tersebut.
function salinDetailNilai(kunci, kol) {
  const [guruId, mapel, rombel] = kunci.split('|');
  const sumber = nilaiAktif().filter(n => n.guruId === guruId);
  const { baris } = hitungLeger(kelasSatu(rombel), mapel, sumber);
  if (!baris.length) { showToast('Belum ada siswa.', false); return; }
  if (kol === 'na') { salinTeks(baris.map(r => bulat(r.na) ?? '').join('\n'), `NA ${mapel} ${rombel} disalin.`); return; }
  if (kol === 'deskripsi') { salinTeks(baris.map(r => r.deskripsi).join('\n'), `Deskripsi ${mapel} ${rombel} disalin.`); return; }
  const k = sumber.find(x => x.id === kol);
  if (k) salinTeks(baris.map(r => num(k.nilai?.[r.s.id]) ?? '').join('\n'), `Kolom "${k.nama}" (${rombel}) disalin.`);
}

async function exportRekapNilai() {
  const rows = rekapKelengkapan();
  if (!rows.length) { showToast('Belum ada nilai untuk diekspor.', false); return; }
  showLoading('Menyiapkan ekspor...');
  try {
    const XLSX = await ensureXLSX();
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.map(r => ({
      Guru: r.guru, Rombel: r.rombel, Mapel: r.mapel,
      Formatif: r.formatif, 'Sumatif LM': r.sumatif, SAS: r.sas,
      'Terisi (%)': r.persen,
    }))), 'Kelengkapan');

    // Leger tiap rombel yang sudah punya nilai, satu sheet per rombel.
    for (const rombel of rombelListSiswa()) {
      const { mapelSet, baris } = legerRombel(rombel);
      if (!mapelSet.length || !baris.length) continue;
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(baris.map((r, i) => {
        const o = { No: i + 1, NISN: r.s.nisn || '', Nama: r.s.nama };
        for (const m of mapelSet) o[m] = r.na[m] ?? '';
        return o;
      })), `Leger ${rombel}`.slice(0, 31));
    }
    xlsxDownload(wb, `rekap_nilai_${smtLihat().semester}_${smtLihat().tp.replace('/', '-')}.xlsx`);
    showToast('Rekap nilai diekspor.');
  } catch (e) { console.error(e); showToast('Gagal ekspor.', false); }
  hideLoading();
}

// ═══════════════════ ADMIN: PENGATURAN ═══════════════════
function renderASet() {
  // Daftar rombel/mapel selalu dari data tersimpan (perubahan dipersist langsung
  // oleh setAddItem/setDelItem, tidak menunggu tombol Simpan).
  aSetState = { rombel: [...(sekolah.rombel || [])], mapel: [...(sekolah.mapel || [])] };
  // Jangan reset isian identitas yang sedang diedit saat halaman dirender ulang.
  const curNama = document.getElementById('set-nama')?.value;
  const curTp = document.getElementById('set-tp')?.value;
  const curSmt = document.getElementById('set-smt')?.value || sekolah.semester;
  const curKota = document.getElementById('set-kota')?.value;
  const curKepala = document.getElementById('set-kepala')?.value;
  const curNipKepala = document.getElementById('set-nip-kepala')?.value;
  const curKktp = document.getElementById('set-kktp')?.value;
  const curUrut = document.getElementById('set-urut')?.value;
  const curBf = document.getElementById('set-bobot-f')?.value;
  const curBs = document.getElementById('set-bobot-s')?.value;
  const curBsas = document.getElementById('set-bobot-sas')?.value;
  // KKTP per mapel: pertahankan isian yang sedang diedit; kalau halaman baru
  // dibuka, ambil dari data tersimpan. Mapel yang baru ditambah tampil kosong.
  const curKktpMapel = {};
  let sedangEdit = false;
  document.querySelectorAll('#page-a-set .kktp-mapel').forEach(el => {
    sedangEdit = true;
    curKktpMapel[el.dataset.mapel] = el.value;
  });
  const kktpDefault = curKktp ?? sekolah.kktpMin ?? 70;
  const nilaiKktpMapel = m =>
    sedangEdit ? (curKktpMapel[m] ?? '') : (sekolah.kktpMapel?.[m] ?? '');
  const el = document.getElementById('page-a-set');
  el.innerHTML = `
    <div class="card card-sage">
      <div class="section-title">${ico('building',15)} Identitas Sekolah</div>
      <div class="input-wrap"><label>Nama Sekolah/Madrasah</label><input id="set-nama" class="input" value="${esc(curNama ?? sekolah.nama)}"/></div>
      <div class="grid2">
        <div class="input-wrap"><label>Tahun Pelajaran</label><input id="set-tp" class="input" value="${esc(curTp ?? sekolah.tahunPelajaran)}" placeholder="2026/2027"/></div>
        <div class="input-wrap"><label>Semester</label>
          <select id="set-smt" class="input">
            <option ${curSmt === 'Ganjil' ? 'selected' : ''}>Ganjil</option>
            <option ${curSmt === 'Genap' ? 'selected' : ''}>Genap</option>
          </select></div>
      </div>
      <div class="hint" style="margin:2px 0 10px">Data di bawah dipakai untuk kop dan kolom tanda tangan pada laporan PDF jurnal bulanan guru.</div>
      <div class="grid2">
        <div class="input-wrap"><label>Kota / Tempat</label><input id="set-kota" class="input" value="${esc(curKota ?? sekolah.kota ?? '')}" placeholder="cth: Tarakan"/></div>
        <div class="input-wrap"><label>NIP Kepala Madrasah <span class="opt">(opsional)</span></label><input id="set-nip-kepala" class="input" value="${esc(curNipKepala ?? sekolah.nipKepala ?? '')}" placeholder="NIP / NUPTK"/></div>
      </div>
      <div class="input-wrap"><label>Nama Kepala Madrasah <span class="opt">(opsional)</span></label><input id="set-kepala" class="input" value="${esc(curKepala ?? sekolah.kepala ?? '')}" placeholder="Nama beserta gelar"/></div>
    </div>
    <div class="card">
      <div class="section-title">${ico('star',15)} Penilaian</div>
      <div class="hint" style="margin-bottom:10px">
        Dipakai pada menu Nilai milik guru; hanya admin yang dapat mengubahnya.
        Samakan bobot dengan menu <b>Bobot</b> di RDM,
        dan urutan siswa dengan urutan pada template Excel RDM agar nilai bisa disalin per kolom.
        Tersimpan bersama tombol Simpan Identitas Sekolah di bawah.
      </div>
      <div class="grid2">
        <div class="input-wrap"><label>Batas Tuntas KKTP <span class="opt">(default)</span></label>
          <input id="set-kktp" class="input" type="number" min="0" max="100" value="${esc(kktpDefault)}"
            oninput="setKktpPlaceholder(this.value)"/></div>
        <div class="input-wrap"><label>Urutan Siswa</label>
          <select id="set-urut" class="input">
            ${URUT_SISWA.map(u => `<option value="${u.key}" ${(curUrut ?? sekolah.urutSiswa) === u.key ? 'selected' : ''}>${esc(u.label)}</option>`).join('')}
          </select></div>
      </div>
      <div class="input-wrap" style="margin-bottom:2px"><label>KKTP per Mata Pelajaran</label></div>
      <div class="hint" style="margin-bottom:8px">Kosongkan bila mapel tersebut mengikuti batas tuntas default di atas.</div>
      <div class="grid2">
        ${aSetState.mapel.map(m => `
        <div class="input-wrap"><label class="opt">${esc(m)}</label>
          <input class="input kktp-mapel" data-mapel="${esc(m)}" type="number" min="0" max="100"
            placeholder="${esc(kktpDefault)}" value="${esc(nilaiKktpMapel(m))}"/></div>`).join('')
          || '<span class="hint">Belum ada mapel.</span>'}
      </div>
      <div class="input-wrap" style="margin-bottom:4px"><label>Bobot Nilai Akhir (%)</label></div>
      <div class="grid3">
        <div class="input-wrap"><label class="opt">Formatif</label>
          <input id="set-bobot-f" class="input" type="number" min="0" max="100" value="${esc(curBf ?? bobotNilai().formatif)}"/></div>
        <div class="input-wrap"><label class="opt">Sumatif LM</label>
          <input id="set-bobot-s" class="input" type="number" min="0" max="100" value="${esc(curBs ?? bobotNilai().sumatif)}"/></div>
        <div class="input-wrap"><label class="opt">SAS</label>
          <input id="set-bobot-sas" class="input" type="number" min="0" max="100" value="${esc(curBsas ?? bobotNilai().sas)}"/></div>
      </div>
    </div>
    <div class="card">
      <div class="section-title">${ico('tag',15)} Daftar Rombel</div>
      <div class="hint" style="margin-bottom:8px">Klik nama rombel untuk mengelola: ganti nama, atur anggota, dan migrasi siswa ke rombel setingkat. Perubahan langsung tersimpan otomatis; menghapus rombel tidak menghapus data siswanya.</div>
      <label style="display:flex;gap:9px;align-items:flex-start;padding:10px 12px;margin-bottom:10px;
        border:1px solid var(--border);border-radius:12px;cursor:pointer">
        <input type="checkbox" ${gabungAktif() ? 'checked' : ''} onchange="setGabungRombel(this.checked)" style="margin-top:2px"/>
        <span>
          <span style="font-size:13px;font-weight:800">Gabungkan rombel setingkat saat pengisian</span>
          <span class="hint" style="display:block;margin-top:3px">
            Dipakai bila rombel setingkat belajar dalam satu ruang. Guru mengisi jurnal, absensi,
            dan nilai <b>sekali</b> untuk ${esc(daftarKelasTeks() || '7A+7B, 8A+8B, …')} —
            laporan, rekap, dan ekspor tetap <b>dipisah per rombel</b>.
          </span>
        </span>
      </label>
      <div class="kbc-wrap" style="margin-bottom:10px">
        ${aSetState.rombel.map(r => `<div class="chip on"><span style="cursor:pointer" title="Kelola rombel" onclick="kelolaRombel('${escArg(r)}')">${esc(r)}</span><span style="cursor:pointer;display:inline-flex" title="Hapus" onclick="setDelItem('rombel','${escArg(r)}')">${ico('x', 13)}</span></div>`).join('') || '<span class="hint">Belum ada rombel.</span>'}
      </div>
      <div style="display:flex;gap:8px">
        <input id="set-add-rombel" class="input" placeholder="cth: 7C" style="flex:1"/>
        <button class="btn btn-sage" onclick="setAddItem('rombel')">${ico('plus',16)}</button>
      </div>
    </div>
    <div class="card">
      <div class="section-title">${ico('book',15)} Daftar Mata Pelajaran</div>
      <div class="hint" style="margin-bottom:8px">Perubahan langsung tersimpan otomatis.</div>
      <div class="kbc-wrap" style="margin-bottom:10px">
        ${aSetState.mapel.map(m => `<div class="chip on">${esc(m)}<span style="cursor:pointer;display:inline-flex" title="Hapus" onclick="setDelItem('mapel','${escArg(m)}')">${ico('x', 13)}</span></div>`).join('') || '<span class="hint">Belum ada mapel.</span>'}
      </div>
      <div style="display:flex;gap:8px">
        <input id="set-add-mapel" class="input" placeholder="Nama mapel baru" style="flex:1"/>
        <button class="btn btn-sage" onclick="setAddItem('mapel')">${ico('plus',16)}</button>
      </div>
    </div>
    <button class="btn btn-sage" style="width:100%;padding:13px;margin-bottom:12px" onclick="simpanSekolah()">${ico('save',14)} Simpan Identitas Sekolah</button>
    <div class="card">
      <div class="section-title">${ico('key',15)} Akun Admin</div>
      <div class="input-wrap"><label>Username Admin</label><input id="adm-user" class="input" placeholder="admin"/></div>
      <div class="input-wrap"><label>Password Baru</label><input id="adm-pw" class="input" type="password"/><button class="eye" onclick="togglePw('adm-pw',this)">${ico('eye',16)}</button></div>
      <div class="input-wrap"><label>Ulangi Password Baru</label><input id="adm-pw2" class="input" type="password"/><button class="eye" onclick="togglePw('adm-pw2',this)">${ico('eye',16)}</button></div>
      <button class="btn btn-teal" style="width:100%" onclick="simpanAdmin()">Simpan Akun Admin</button>
    </div>`;
  getAkun('admin').then(adm => { document.getElementById('adm-user').value = adm?.username || 'admin'; }).catch(() => {});
}

// Ringkasan kelas gabungan untuk ditampilkan di Setelan, mis. "7A+7B · 8A+8B".
function daftarKelasTeks() {
  return kelasDariRombel(aSetState?.rombel || rombelList(), true)
    .map(k => k.label).join(' · ');
}

// Penggabungan hanya mengubah cara pengisian; dokumen lama tidak ikut berubah,
// jadi mengaktif/menonaktifkannya aman kapan saja.
async function setGabungRombel(on) {
  showLoading('Menyimpan...');
  try {
    await saveSekolahDoc({ gabungRombel: !!on });
    showToast(on
      ? 'Pengisian digabung per tingkat. Laporan tetap dipisah per rombel.'
      : 'Pengisian kembali per rombel.');
  } catch (e) {
    console.error(e);
    showToast('Gagal menyimpan perubahan. Periksa koneksi.', false);
  }
  hideLoading();
  renderASet();
}

// Placeholder KKTP tiap mapel mengikuti angka default yang sedang diketik,
// agar admin melihat batas yang benar-benar berlaku bagi mapel kosong.
function setKktpPlaceholder(val) {
  const v = num(val);
  const teks = v === null ? '' : String(Math.min(100, Math.max(0, Math.round(v))));
  document.querySelectorAll('#page-a-set .kktp-mapel').forEach(el => { el.placeholder = teks; });
}

async function setAddItem(kind) {
  const inp = document.getElementById('set-add-' + kind);
  let v = inp.value.trim();
  if (kind === 'rombel') v = v.toUpperCase();
  if (!v) return;
  if (aSetState[kind].includes(v)) { showToast('Sudah ada di daftar.', false); return; }
  const list = [...aSetState[kind], v];
  if (kind === 'rombel') list.sort(cmpRombel);
  await persistDaftar(kind, list, `${kind === 'rombel' ? 'Rombel' : 'Mapel'} "${v}" ditambahkan.`);
  document.getElementById('set-add-' + kind).focus();
}

function setDelItem(kind, v) {
  const list = aSetState[kind].filter(x => x !== v);
  const doDelete = () =>
    persistDaftar(kind, list, `${kind === 'rombel' ? 'Rombel' : 'Mapel'} "${v}" dihapus.`);
  if (kind === 'rombel') {
    const n = siswaByRombel(v).length;
    if (n > 0) {
      confirmAction('Hapus Rombel',
        `Masih ada <b>${n} siswa</b> terdaftar di rombel <b>${esc(v)}</b>.<br>` +
        `Rombel akan hilang dari pilihan jurnal, tetapi data siswanya <b>tidak ikut terhapus</b> ` +
        `(masih bisa dilihat lewat filter di menu Siswa). Lanjutkan?`, doDelete);
      return;
    }
  }
  doDelete();
}

// Simpan daftar rombel/mapel langsung ke Firestore, lalu render ulang dari data tersimpan.
async function persistDaftar(kind, list, okMsg) {
  showLoading('Menyimpan...');
  try {
    const patch = { [kind]: list };
    // Buang KKTP milik mapel yang sudah dihapus, agar tidak menumpuk.
    if (kind === 'mapel' && sekolah.kktpMapel) {
      patch.kktpMapel = Object.fromEntries(
        Object.entries(sekolah.kktpMapel).filter(([m]) => list.includes(m)));
    }
    await saveSekolahDoc(patch);
    showToast(okMsg);
  } catch (e) {
    console.error(e);
    showToast('Gagal menyimpan perubahan. Periksa koneksi.', false);
  }
  hideLoading();
  renderASet();
}

async function simpanSekolah() {
  const nama = document.getElementById('set-nama').value.trim();
  const tp = document.getElementById('set-tp').value.trim();
  if (!nama || !tp) { showToast('Nama sekolah & tahun pelajaran wajib diisi.', false); return; }
  const jepit = id => Math.min(100, Math.max(0, num(document.getElementById(id).value) ?? 0));
  const bobot = { formatif: jepit('set-bobot-f'), sumatif: jepit('set-bobot-s'), sas: jepit('set-bobot-sas') };
  if (bobot.formatif + bobot.sumatif + bobot.sas === 0) {
    showToast('Total bobot nilai akhir tidak boleh 0.', false); return;
  }
  // Hanya mapel yang benar-benar diisi yang disimpan; sisanya ikut default.
  const kktpMapel = {};
  document.querySelectorAll('#page-a-set .kktp-mapel').forEach(el => {
    const v = num(el.value);
    if (v !== null) kktpMapel[el.dataset.mapel] = Math.min(100, Math.max(0, Math.round(v)));
  });
  const smtBaru = document.getElementById('set-smt').value;
  const ganti = tp !== sekolah.tahunPelajaran || smtBaru !== sekolah.semester;
  if (ganti && !simpanSekolah.yakin) {
    confirmAction('Ganti Semester',
      `Semester aktif diganti dari <b>${esc(sekolah.semester)} ${esc(sekolah.tahunPelajaran)}</b> menjadi
       <b>${esc(smtBaru)} ${esc(tp)}</b>.<br><br>
       Tidak ada data yang dihapus. Nilai semester ${esc(sekolah.semester)} ${esc(sekolah.tahunPelajaran)} tetap tersimpan
       dan bisa dibuka lewat pilihan <b>Semester (arsip)</b> di menu Nilai; menu Nilai guru dimulai kosong untuk semester baru.
       Jurnal tetap tersimpan menurut tanggalnya.`,
      () => { simpanSekolah.yakin = true; simpanSekolah().finally(() => { simpanSekolah.yakin = false; }); });
    return;
  }
  showLoading('Menyimpan...');
  try {
    await saveSekolahDoc({
      nama, tahunPelajaran: tp,
      semester: smtBaru,
      kota: document.getElementById('set-kota').value.trim(),
      kepala: document.getElementById('set-kepala').value.trim(),
      nipKepala: document.getElementById('set-nip-kepala').value.trim(),
      kktpMin: jepit('set-kktp'),
      kktpMapel,
      urutSiswa: document.getElementById('set-urut').value,
      bobot,
    });
    document.getElementById('a-header-sub').textContent =
      `${sekolah.nama} · TP ${sekolah.tahunPelajaran} · ${sekolah.semester}`;
    if (ganti) { smtArsip = null; nilaiSemua = []; nilaiSemuaLoaded = false; }
    showToast('Pengaturan disimpan.');
  } catch (e) { showToast('Gagal menyimpan.', false); }
  hideLoading();
}

async function simpanAdmin() {
  const username = document.getElementById('adm-user').value.trim().toLowerCase();
  const pw = document.getElementById('adm-pw').value;
  const pw2 = document.getElementById('adm-pw2').value;
  if (!username) { showToast('Username admin wajib diisi.', false); return; }
  if (!pw) { showToast('Isi password baru.', false); return; }
  if (pw.length < 6) { showToast('Password minimal 6 karakter.', false); return; }
  if (pw !== pw2) { showToast('Konfirmasi password tidak cocok.', false); return; }
  showLoading('Menyimpan...');
  try {
    const pwHash = await hashPw(pw);
    await setDoc(doc(fs, 'jm_akun', 'admin'), { role: 'admin', username, pwHash });
    // Hash berubah → sesi perangkat ini diperbarui agar tidak ikut tertolak.
    await tulisSesi('admin', pwHash);
    showToast('Akun admin diperbarui.');
    document.getElementById('adm-pw').value = '';
    document.getElementById('adm-pw2').value = '';
  } catch (e) { showToast('Gagal menyimpan.', false); }
  hideLoading();
}

// ═══════════════════ ADMIN: KELOLA ROMBEL ═══════════════════
// Klik nama rombel di Setelan → modal: ganti nama, atur anggota,
// migrasi siswa ke rombel setingkat, atau tarik siswa dari rombel lain.
let mrRombel = null;
let mrSel = new Set();     // anggota terpilih (untuk dipindahkan)
let mrAddSel = new Set();  // calon dari rombel lain (untuk dimasukkan)
let mrAddSrc = '';         // rombel sumber pada bagian "masukkan siswa"

function kelolaRombel(r) {
  mrRombel = r; mrSel = new Set(); mrAddSel = new Set(); mrAddSrc = '';
  renderModalRombel();
  openModal('modal-rombel');
}

function renderModalRombel() {
  const r = mrRombel;
  document.getElementById('mr-title').innerHTML = `${ico('tag', 17)} Kelola Rombel ${esc(r)}`;
  const anggota = siswaByRombel(r);
  const keluar = siswaByRombelSemua(r).length - anggota.length;
  // Tujuan boleh rombel mana pun: mutasi setingkat (7A ↔ 7B) maupun lintas
  // tingkat (siswa mengulang atau menyusul naik) sama-sama terjadi di lapangan.
  const target = rombelList().filter(x => x !== r);
  const sumberList = rombelListSiswa().filter(x => x !== r);
  const calon = mrAddSrc ? siswaByRombel(mrAddSrc) : [];
  const allChecked = anggota.length > 0 && anggota.every(s => mrSel.has(s.id));
  const rowSiswa = (s, sel, fn) => `
    <label style="display:flex;align-items:center;gap:9px;padding:7px 0;border-bottom:1px solid var(--bg2);cursor:pointer;font-size:13px;font-weight:700">
      <input type="checkbox" ${sel.has(s.id) ? 'checked' : ''} onchange="${fn}('${s.id}',this.checked)"/>
      <span style="flex:1">${esc(s.nama)}</span><span class="hint">${esc(s.nisn || '')}</span>
    </label>`;
  document.getElementById('mr-body').innerHTML = `
    <div class="input-wrap"><label>Ganti Nama Rombel</label>
      <div style="display:flex;gap:8px">
        <input id="mr-rename" class="input" value="${esc(r)}" style="flex:1"/>
        <button class="btn btn-teal" onclick="renameRombel()">Simpan</button>
      </div>
      <div class="hint" style="margin-top:5px">Rombel semua siswanya ikut diperbarui. Jurnal lama tetap memakai nama lama.</div>
    </div>
    <div class="section-title" style="margin-top:4px">${ico('users', 15)} Anggota Aktif <span class="badge-mini">${anggota.length} siswa</span></div>
    ${keluar ? `<div class="hint" style="margin-bottom:6px">${keluar} siswa lain pernah tercatat di rombel ini tetapi sudah pindah/berhenti/lulus — lihat di menu Siswa dengan filter status.</div>` : ''}
    ${anggota.length ? `
      <label class="hint" style="display:flex;align-items:center;gap:8px;margin-bottom:5px;cursor:pointer">
        <input type="checkbox" ${allChecked ? 'checked' : ''} onchange="mrPilihSemua(this.checked)"/> Pilih semua
      </label>
      <div style="max-height:190px;overflow-y:auto;border:1px solid var(--border);border-radius:12px;padding:2px 12px;margin-bottom:10px">
        ${anggota.map(s => rowSiswa(s, mrSel, 'mrToggle')).join('')}
      </div>
      <div style="display:flex;gap:8px;align-items:center;margin-bottom:16px">
        <select id="mr-target" class="input" style="flex:1;font-size:14px;padding:9px 12px">
          <option value="">— rombel tujuan —</option>
          ${target.map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join('')}
        </select>
        <button class="btn btn-sage" onclick="migrasiSiswa()">${ico('repeat', 13)} Pindahkan</button>
      </div>`
    : `<div class="empty" style="padding:14px">Belum ada siswa di rombel ini.</div>`}
    <div class="section-title">${ico('plus', 15)} Masukkan Siswa dari Rombel Lain</div>
    <select class="input" style="font-size:14px;padding:9px 12px;margin-bottom:8px" onchange="mrSetSumber(this.value)">
      <option value="">— pilih rombel sumber —</option>
      ${sumberList.map(x => `<option value="${esc(x)}" ${x === mrAddSrc ? 'selected' : ''}>${esc(x)}</option>`).join('')}
    </select>
    ${mrAddSrc ? (calon.length ? `
      <div style="max-height:160px;overflow-y:auto;border:1px solid var(--border);border-radius:12px;padding:2px 12px;margin-bottom:10px">
        ${calon.map(s => rowSiswa(s, mrAddSel, 'mrAddToggle')).join('')}
      </div>
      <button class="btn btn-teal" style="width:100%" onclick="masukkanSiswa()">${ico('check', 14)} Masukkan ke ${esc(r)}</button>`
    : `<div class="empty" style="padding:12px">Tidak ada siswa di rombel sumber.</div>`) : ''}`;
}

function mrToggle(id, on) { on ? mrSel.add(id) : mrSel.delete(id); }
function mrAddToggle(id, on) { on ? mrAddSel.add(id) : mrAddSel.delete(id); }
function mrPilihSemua(on) {
  mrSel = on ? new Set(siswaByRombel(mrRombel).map(s => s.id)) : new Set();
  renderModalRombel();
}
function mrSetSumber(v) { mrAddSrc = v; mrAddSel = new Set(); renderModalRombel(); }

async function renameRombel() {
  const lama = mrRombel;
  const baru = document.getElementById('mr-rename').value.trim().toUpperCase();
  if (!baru) { showToast('Nama rombel tidak boleh kosong.', false); return; }
  if (baru === lama) { showToast('Nama tidak berubah.', false); return; }
  if (rombelList().includes(baru)) { showToast(`Rombel ${baru} sudah ada.`, false); return; }
  const n = siswaByRombelSemua(lama).length;
  confirmAction('Ganti Nama Rombel',
    `Rombel <b>${esc(lama)}</b> akan diganti menjadi <b>${esc(baru)}</b>. Rombel pada <b>${n} siswa</b> ikut diperbarui. Lanjutkan?`,
    async () => {
      showLoading('Mengganti nama...');
      try {
        // Semua siswa rombel ini ikut ganti nama, termasuk yang sudah keluar,
        // supaya arsipnya tetap menempel pada rombel yang sama.
        for (const s of siswaByRombelSemua(lama))
          await tulisSiswa(s.id, { rombel: baru });
        const list = rombelList().map(x => x === lama ? baru : x).sort(cmpRombel);
        await saveSekolahDoc({ rombel: list });
        await loadSiswa();
        mrRombel = baru; mrSel = new Set(); mrAddSel = new Set();
        showToast(`Nama rombel diganti menjadi ${baru}.`);
        renderModalRombel(); renderASet();
      } catch (e) { console.error(e); showToast('Gagal mengganti nama.', false); }
      hideLoading();
    });
}

async function pindahkanSiswaIds(ids, target, okMsg) {
  showLoading('Menyimpan...');
  try {
    for (const id of ids) {
      const s = siswaList.find(x => x.id === id); if (!s) continue;
      await tulisSiswa(id, { rombel: target }, { aksi: 'pindah', dari: s.rombel, ke: target });
    }
    await loadSiswa();
    showToast(okMsg);
  } catch (e) { console.error(e); showToast('Gagal menyimpan perubahan.', false); }
  hideLoading();
  renderModalRombel();
}

async function migrasiSiswa() {
  const target = document.getElementById('mr-target').value;
  if (!target) { showToast('Pilih rombel tujuan.', false); return; }
  if (!mrSel.size) { showToast('Centang dulu siswa yang akan dipindahkan.', false); return; }
  const n = mrSel.size; const ids = [...mrSel]; mrSel = new Set();
  await pindahkanSiswaIds(ids, target, `${n} siswa dipindahkan ke ${target}.`);
}

async function masukkanSiswa() {
  if (!mrAddSel.size) { showToast('Centang dulu siswa yang akan dimasukkan.', false); return; }
  const n = mrAddSel.size; const ids = [...mrAddSel]; mrAddSel = new Set();
  await pindahkanSiswaIds(ids, mrRombel, `${n} siswa dimasukkan ke ${mrRombel}.`);
}

// ═══════════════════ KONFIRMASI GENERIK ═══════════════════
function confirmAction(title, msgHTML, fn) {
  document.getElementById('mc-title').textContent = title;
  document.getElementById('mc-msg').innerHTML = msgHTML;
  document.getElementById('mc-ok').onclick = () => { closeModal('modal-confirm'); fn(); };
  openModal('modal-confirm');
}

// ═══════════════════ INIT ═══════════════════
async function init() {
  initIcons();
  // Enter → login
  document.getElementById('l-pass').addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); });
  localStorage.removeItem('jm_session'); // sesi format lama (bisa dipalsukan) — tidak dipakai lagi
  try {
    await auth.authStateReady();
    if (auth.currentUser) {
      const d = await getDoc(doc(fs, 'jm_sesi', auth.currentUser.uid));
      if (d.exists() && await pulihkanSesi(d.data().akun, d.data().pwHash)) {
        await enterApp(); hideLoading(); return;
      }
      await keluarSesi();
    }
  } catch (e) { console.error(e); try { await keluarSesi(); } catch (_) { /* abaikan */ } }
  showScreen('login');
  hideLoading();
}

// Service worker (PWA)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./service-worker.js').catch(() => {}));
}

// Ekspos fungsi untuk atribut onclick di HTML.
Object.assign(window, {
  setLoginRole, doLogin, doLogout, togglePw, gNav, aNav,
  renderAbsenList, setAbsen, setSemuaAbsen, toggleKbc, simpanJurnal, resetJurnalForm,
  editJurnal, hapusJurnal, lihatJurnal, gRiwayatBulan,
  exportSemuaRiwayat, openModalEksporSemua, esToggleGuru, esPilihSemua, unduhEksporSemua, simpanProfilGuru,
  openModalGuru, toggleMgMapel, simpanGuru, resetPwGuru, hapusGuru,
  exportDataGuru, exportDataSiswa,
  aSiswaFilter, aSiswaFilterStatus, aSiswaCari, openModalSiswa, simpanSiswa, hapusSiswa, hapusSiswaRombel,
  openModalMutasi, setMutasiStatus, simpanMutasi,
  openModalNaik, nkSetTarget, nkToggleDetail, nkToggleSiswa, nkPilihSemua, prosesKenaikan,
  openModalUpload, downloadTemplateSiswa, prosesUploadSiswa,
  aJurnalTgl, aJurnalGuru, exportJurnalBulan,
  verifikasiBulan, verifikasiSemua, bukaKunciVerif, renderKeterlaksanaan, exportKeterlaksanaan,
  exportPdfNilai, exportPdfDetailNilai,
  exportPdfRiwayat, exportPdfJurnalGuru,
  openModalFormulir, mfToggleRombel, unduhFormulirPDF,
  rekapSet, exportRekap,
  bukaDetailNilai, tutupDetailNilai, exportRekapNilai, exportRDM, salinDetailNilai,
  pasteNilai, enterNilai,
  nilaiFilter, nilaiView, nilaiLegerRombel, gantiSmtLihat, nilaiInputRombel, gabungkanPenilaian, bukaNilai, setNilaiInput, normalNilai, tutupNilaiInput,
  simpanNilaiKolom, hapusNilai, salinKolom, exportNilai,
  setAddItem, setDelItem, simpanSekolah, simpanAdmin, setKktpPlaceholder, setGabungRombel,
  kelolaRombel, renameRombel, migrasiSiswa, masukkanSiswa,
  mrToggle, mrAddToggle, mrPilihSemua, mrSetSumber,
  closeModal, openModal,
});

init();
