// Uji firestore.rules dengan Firestore Emulator (butuh Java 21+).
// Jalankan dari folder ini:
//   npm i firebase-tools@14 @firebase/rules-unit-testing firebase
//   npx firebase emulators:exec --only firestore --project demo-jg "node firestore-rules.test.mjs"
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { readFileSync } from 'fs';
import { doc, getDoc, setDoc, deleteDoc, getDocs, collection, query, where } from 'firebase/firestore';
const env = await initializeTestEnvironment({ projectId: 'demo-jg', firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 8080 } });
const H = 'h-admin', G = 'h-guru';
await env.withSecurityRulesDisabled(async c => {
  const db = c.firestore();
  await setDoc(doc(db, 'jm_akun/admin'), { role: 'admin', username: 'admin', pwHash: H });
  await setDoc(doc(db, 'jm_akun/guru_budi'), { role: 'guru', username: 'budi', guruId: 'g1', pwHash: G });
  await setDoc(doc(db, 'jm_guru/g1'), { nama: 'Budi', username: 'budi', mapel: ['IPA'] });
  await setDoc(doc(db, 'jm_guru/g2'), { nama: 'Ani', username: 'ani', mapel: [] });
  await setDoc(doc(db, 'jm_nilai/n2'), { guruId: 'g2', mapel: 'IPA', tahunPelajaran: 'x', semester: 'y' });
  await setDoc(doc(db, 'jm_config/sekolah'), { nama: 'S' });
});
const db = uid => env.authenticatedContext(uid).firestore();
const anon = env.unauthenticatedContext().firestore();
let n = 0; const t = async (nama, p) => { await p; console.log('ok', ++n, nama); };

await t('aplikasi lama (att_*) tetap terbuka', assertSucceeds(setDoc(doc(anon, 'att_1772676259364/x'), { a: 1 })));
await t('aplikasi lama (users) tetap terbuka', assertSucceeds(getDoc(doc(anon, 'users/u1'))));
await t('subkoleksi aplikasi lama tetap terbuka', assertSucceeds(setDoc(doc(anon, 'accessGrants/a/b/c'), { a: 1 })));
await t('tamu tak bisa tulis jm_jurnal', assertFails(setDoc(doc(anon, 'jm_jurnal/zz'), { guruId: 'g1' })));
await t('tamu tak bisa baca jm_akun', assertFails(getDoc(doc(anon, 'jm_akun/admin'))));
await t('tamu baca sekolah', assertSucceeds(getDoc(doc(anon, 'jm_config/sekolah'))));
await t('tamu tak baca guru', assertFails(getDocs(collection(anon, 'jm_guru'))));
const A = db('uA'), B = db('uB'), X = db('uX');
await t('sesi admin salah pw ditolak', assertFails(setDoc(doc(X, 'jm_sesi/uX'), { akun: 'admin', pwHash: 'salah', at: 1 })));
await t('sesi admin benar', assertSucceeds(setDoc(doc(A, 'jm_sesi/uA'), { akun: 'admin', pwHash: H, at: 1 })));
await t('sesi guru benar', assertSucceeds(setDoc(doc(B, 'jm_sesi/uB'), { akun: 'guru_budi', pwHash: G, at: 1 })));
await t('tulis sesi orang lain ditolak', assertFails(setDoc(doc(X, 'jm_sesi/uA'), { akun: 'guru_budi', pwHash: G, at: 1 })));
await t('field tambahan sesi ditolak', assertFails(setDoc(doc(X, 'jm_sesi/uX'), { akun: 'guru_budi', pwHash: G, at: 1, role: 'admin' })));
await t('guru tak baca akun', assertFails(getDoc(doc(B, 'jm_akun/guru_budi'))));
await t('admin baca akun', assertSucceeds(getDoc(doc(A, 'jm_akun/guru_budi'))));
await t('guru tak bisa buat admin', assertFails(setDoc(doc(B, 'jm_akun/admin'), { role: 'admin', username: 'x', pwHash: 'z' })));
await t('guru baca guru', assertSucceeds(getDocs(query(collection(B, 'jm_guru'), where('username', '==', 'budi')))));
await t('guru ubah profil sendiri', assertSucceeds(setDoc(doc(B, 'jm_guru/g1'), { nama: 'Budi', username: 'budi', mapel: ['IPA'], hp: '1' })));
await t('guru ubah mapel sendiri ditolak', assertFails(setDoc(doc(B, 'jm_guru/g1'), { nama: 'Budi', username: 'budi', mapel: ['IPA', 'IPS'] })));
await t('guru ubah guru lain ditolak', assertFails(setDoc(doc(B, 'jm_guru/g2'), { nama: 'X', username: 'ani', mapel: [] })));
await t('guru tulis siswa ditolak', assertFails(setDoc(doc(B, 'jm_siswa/s1'), { nama: 'x' })));
await t('admin tulis siswa', assertSucceeds(setDoc(doc(A, 'jm_siswa/s1'), { nama: 'x' })));
await t('guru buat nilai sendiri', assertSucceeds(setDoc(doc(B, 'jm_nilai/n1'), { guruId: 'g1', mapel: 'IPA', tahunPelajaran: 'x', semester: 'y' })));
await t('guru buat nilai atas nama lain ditolak', assertFails(setDoc(doc(B, 'jm_nilai/n3'), { guruId: 'g2' })));
await t('guru hapus nilai guru lain ditolak', assertFails(deleteDoc(doc(B, 'jm_nilai/n2'))));
await t('guru query nilai semester', assertSucceeds(getDocs(query(collection(B, 'jm_nilai'), where('guruId', '==', 'g1'), where('tahunPelajaran', '==', 'x'), where('semester', '==', 'y')))));
await t('guru buat jurnal sendiri', assertSucceeds(setDoc(doc(B, 'jm_jurnal/j1'), { guruId: 'g1', tanggal: '2026-12-01' })));
await t('admin verifikasi bulan', assertSucceeds(setDoc(doc(A, 'jm_verif/g1_2026-12'), { guruId: 'g1', ym: '2026-12', at: 1 })));
await t('guru tak bisa verifikasi', assertFails(setDoc(doc(B, 'jm_verif/g1_2026-11'), { guruId: 'g1', ym: '2026-11', at: 1 })));
await t('guru tak bisa buka kunci', assertFails(deleteDoc(doc(B, 'jm_verif/g1_2026-12'))));
await t('jurnal terkunci tak bisa diubah', assertFails(setDoc(doc(B, 'jm_jurnal/j1'), { guruId: 'g1', tanggal: '2026-12-01', materi: 'x' })));
await t('jurnal terkunci tak bisa dihapus', assertFails(deleteDoc(doc(B, 'jm_jurnal/j1'))));
await t('jurnal baru di bulan terkunci ditolak', assertFails(setDoc(doc(B, 'jm_jurnal/j2'), { guruId: 'g1', tanggal: '2026-12-09' })));
await t('jurnal tak bisa dipindah ke bulan terkunci', assertSucceeds(setDoc(doc(B, 'jm_jurnal/j3'), { guruId: 'g1', tanggal: '2027-01-02' }))
  .then(() => assertFails(setDoc(doc(B, 'jm_jurnal/j3'), { guruId: 'g1', tanggal: '2026-12-02' }))));
await t('bulan lain tetap bisa', assertSucceeds(setDoc(doc(B, 'jm_jurnal/j3'), { guruId: 'g1', tanggal: '2027-01-03' })));
await t('admin tetap bisa ubah jurnal terkunci', assertSucceeds(setDoc(doc(A, 'jm_jurnal/j1'), { guruId: 'g1', tanggal: '2026-12-01', materi: 'koreksi' })));
await t('guru tak bisa ubah config', assertFails(setDoc(doc(B, 'jm_config/sekolah'), { nama: 'Z' })));
// reset password → sesi lama mati
await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), 'jm_akun/guru_budi'), { role: 'guru', username: 'budi', guruId: 'g1', pwHash: 'baru' }));
await t('sesi lama mati setelah reset', assertFails(getDocs(collection(B, 'jm_guru'))));
// admin ganti pw → perbarui sesi sendiri
await t('admin ganti pw', assertSucceeds(setDoc(doc(A, 'jm_akun/admin'), { role: 'admin', username: 'admin', pwHash: 'H2' })));
await t('admin perbarui sesi', assertSucceeds(setDoc(doc(A, 'jm_sesi/uA'), { akun: 'admin', pwHash: 'H2', at: 2 })));
await t('admin tetap masuk', assertSucceeds(getDocs(collection(A, 'jm_guru'))));
// instalasi baru
await env.clearFirestore();
await t('bootstrap admin pertama', assertSucceeds(setDoc(doc(X, 'jm_akun/admin'), { role: 'admin', username: 'admin', pwHash: H })));
await t('bootstrap kedua ditolak', assertFails(setDoc(doc(db('uY'), 'jm_akun/admin'), { role: 'admin', username: 'hack', pwHash: 'z' })));
await t('baca config/admin lama ditolak', assertFails(getDoc(doc(X, 'jm_config/admin'))));
await env.cleanup();
console.log('SEMUA LULUS');
