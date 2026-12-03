/**
 * Application module for newsletterPdf; its exports are called by the server or related workflow.
 */

const { basename, join } = require('node:path');
const { buffer } = require('node:stream/consumers');
const PDFDocument = require('pdfkit');
const { editorial, newsletterLayout, reportPhotoReferences } = require('./newsletterLayout');
const { renderReportPhoto } = require('./newsletterReportPhotos');

const navy = '#14304F';
const orange = '#C75B1E';
const logo = join(__dirname, '../public/img/favicon-192.png');

// Reuse the newsletter layout and report-photo pipeline, then draw that issue
// into a PDF buffer so route handlers can stream or store the finished file.
async function createNewsletterPdf(document, db) {
  const layout = newsletterLayout(document.NewsletterEmailBody);
  const reportImages = new Map();
  if (db) {
    for (const ref of reportPhotoReferences(layout)) {
      const bytes = await renderReportPhoto(db, ref, 'story');
      if (bytes) reportImages.set(ref.key, bytes);
    }
  }
  const pdf = new PDFDocument({
    size: 'A4', margin: 54, bufferPages: true, autoFirstPage: false,
    info: { Title: document.Title, Author: 'Solomon Rise & Care' },
  });
  const output = buffer(pdf);
  pdf.addPage();

  const primary = layout.styled ? editorial.navy : navy;
  const accent = layout.styled ? editorial.terracotta : orange;
  const { left, right, bottom } = pdf.page.margins;
  const width = pdf.page.width - left - right;
  pdf.image(logo, left, 53, { fit: [34, 34] });
  pdf.font('Helvetica-Bold').fontSize(13).fillColor(primary)
    .text('Solomon Rise & Care', left + 46, 64, { lineBreak: false });
  pdf.moveTo(left, 102).lineTo(left + width, 102).lineWidth(2).strokeColor(accent).stroke();
  pdf.font(layout.styled ? 'Times-Roman' : 'Helvetica-Bold').fontSize(layout.styled ? 40 : 28)
    .fillColor(primary).text(document.Title, left, 122, { width });
  if (document.PublishedAt) {
    const date = new Date(document.PublishedAt).toLocaleDateString('en-US', {
      month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC',
    });
    pdf.moveDown(0.5).font('Helvetica').fontSize(10).fillColor('#475569').text(date);
  }
  pdf.moveDown(1);

  function addText(text, heading = false) {
    pdf.font(heading ? (layout.styled ? 'Times-Bold' : 'Helvetica-Bold') : 'Helvetica').fontSize(heading ? 16 : 11);
    const textOptions = { width, lineGap: heading ? 2 : 4 };
    if (heading && pdf.y + pdf.heightOfString(text, textOptions) + 30 > pdf.page.height - bottom) {
      pdf.addPage();
    }
    pdf.fillColor(heading ? primary : '#273744').text(text, left, pdf.y, textOptions).moveDown(heading ? 0.4 : 0.85);
  }

  function addPhoto(photo, maxHeight, keepWith = '') {
    if (!photo) return;
    const source = photo.reference ? reportImages.get(photo.reference.key)
      : join(__dirname, '../public/img/newsletters', basename(photo.path));
    if (!source) return;
    const file = pdf.openImage(source);
    const scale = Math.min(width / file.width, maxHeight / file.height);
    const photoWidth = file.width * scale;
    const photoHeight = file.height * scale;
    pdf.font('Helvetica-Bold').fontSize(16);
    const nextHeading = keepWith ? pdf.heightOfString(keepWith, { width }) + 31 : 0;
    if (pdf.y + photoHeight + nextHeading + 31 > pdf.page.height - bottom) pdf.addPage();
    const top = pdf.y;
    pdf.image(file, left + (width - photoWidth) / 2, top, { width: photoWidth });
    pdf.font('Helvetica').fontSize(8).fillColor('#475569')
      .text(photo.reference ? 'From an SR&C field report' : 'From the SR&C photo library', left, top + photoHeight + 5, { width, align: 'center' }).moveDown(1);
  }

  if (layout.styled) {
    addPhoto(layout.cover, 240);
    for (const paragraph of layout.introduction) addText(paragraph);
    for (const { value, label } of layout.stats) {
      addText(value + '  ' + label, true);
    }
    for (const story of layout.stories) {
      addPhoto(story.photo, 166, story.title);
      addText(story.title, true);
      for (const paragraph of story.paragraphs) addText(paragraph);
    }
  } else {
    for (const { text, heading } of layout.sections) addText(text, heading);
  }

  const pages = pdf.bufferedPageRange();
  for (let index = 0; index < pages.count; index++) {
    pdf.switchToPage(pages.start + index);
    pdf.rect(0, 0, pdf.page.width, 8).fill(primary);
    const footerY = pdf.page.height - 37;
    pdf.moveTo(left, footerY - 9).lineTo(left + width, footerY - 9)
      .lineWidth(1).strokeColor('#DCE3EA').stroke();
    pdf.font('Helvetica').fontSize(9).fillColor('#475569')
      .text('Solomon Rise & Care', left, footerY, { lineBreak: false });
    const pageLabel = `Page ${index + 1} of ${pages.count}`;
    pdf.text(pageLabel, left + width - pdf.widthOfString(pageLabel), footerY, { lineBreak: false });
  }
  pdf.end();
  return output;
}

module.exports = { createNewsletterPdf };
