// ── EKSPOR PDF: DAFTAR NILAI (BUKU NILAI GURU) ──
// Bukti asesmen untuk akreditasi: kop madrasah, identitas guru & mapel,
// tabel seluruh kolom penilaian + Nilai Akhir + predikat + deskripsi,
// lalu tanda tangan guru & kepala madrasah. Satu bagian per rombel.

import { ensurePDF, wa, SAGE, gambarKop, gambarIdentitas, gambarTtd, gambarNomorHalaman } from "./pdf-jurnal.js";

/**
 * @param {object} o
 * @param {object} o.sekolah
 * @param {object} o.guru    {nama, nip}
 * @param {string} o.mapel
 * @param {number} o.kktp    batas tuntas mapel
 * @param {Array}  o.bagian  [{rombel, rows}] — rows = baris objek (kolom → nilai), urutan kolom dipertahankan
 */
export async function buildNilaiPDF({ sekolah, guru, mapel, kktp, bagian }) {
  const jsPDF = await ensurePDF();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const PH = doc.internal.pageSize.getHeight();
  const M = 12;

  bagian.forEach(({ rombel, rows }, idx) => {
    if (idx) doc.addPage();
    gambarKop(doc, 'DAFTAR NILAI SISWA', sekolah, 'Alat bantu penilaian guru - nilai resmi tetap pada RDM');
    gambarIdentitas(doc,
      [['Nama Guru', wa(guru.nama || '-')], ['NIP / NUPTK', wa(guru.nip || '-')], ['Mata Pelajaran', wa(mapel)]],
      [['Rombel', wa(rombel)], ['Jumlah Siswa', `${rows.length} siswa`], ['Batas Tuntas (KKTP)', String(kktp)]]);

    const kolom = Object.keys(rows[0] || {});
    const iNa = kolom.indexOf('Nilai Akhir');
    const columnStyles = {};
    kolom.forEach((k, i) => {
      columnStyles[i] = k === 'Nama' ? { cellWidth: 38 } : k === 'Deskripsi' ? { cellWidth: 62 }
        : k === 'Predikat' ? { cellWidth: 20 } : k === 'NISN' ? { cellWidth: 20 } : { halign: 'center' };
    });
    doc.autoTable({
      head: [kolom.map(wa)],
      body: rows.map(r => kolom.map(k => wa(r[k]))),
      startY: 58,
      margin: { top: 16, left: M, right: M, bottom: 16 },
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 7.2, cellPadding: 1.4, valign: 'top',
        lineColor: [190, 190, 190], lineWidth: 0.15, textColor: [25, 25, 25], overflow: 'linebreak' },
      headStyles: { fillColor: SAGE, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 7, halign: 'center', valign: 'middle' },
      alternateRowStyles: { fillColor: [246, 250, 248] },
      columnStyles,
      // NA di bawah KKTP dicetak merah — sama dengan tampilan aplikasi.
      didParseCell: d => {
        if (d.section === 'body' && d.column.index === iNa && d.cell.raw !== '' && Number(d.cell.raw) < kktp)
          d.cell.styles.textColor = [168, 104, 112];
      },
      didDrawPage: d => {
        if (d.pageNumber > 1) {
          doc.setFont('helvetica', 'bold').setFontSize(9).setTextColor(0, 0, 0);
          doc.text(`Daftar Nilai - ${wa(mapel)} - ${wa(rombel)} (lanjutan)`, M, 11);
        }
      },
    });
    let y = (doc.lastAutoTable?.finalY || 58) + 10;
    if (y + 42 > PH - 14) { doc.addPage(); y = 24; }
    gambarTtd(doc, y, sekolah, guru);
  });

  gambarNomorHalaman(doc);
  return doc;
}

// nilai_ipa_7A_Ganjil.pdf
export function namaFileNilai(mapel, rombel, semester) {
  const slug = s => String(s || '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return `nilai_${slug(mapel)}_${slug(rombel)}_${slug(semester)}.pdf`;
}
