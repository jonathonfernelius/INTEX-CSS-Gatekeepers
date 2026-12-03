const { join } = require('node:path');
const { buffer } = require('node:stream/consumers');
const PDFDocument = require('pdfkit');
const { newsletterSections } = require('./newsletters');

const navy = '#14304F';
const orange = '#C75B1E';
const logo = join(__dirname, '../public/img/favicon-192.png');

async function createNewsletterPdf(document) {
  const pdf = new PDFDocument({
    size: 'A4', margin: 54, bufferPages: true, autoFirstPage: false,
    info: { Title: document.Title, Author: 'Solomon Rise & Care' },
  });
  const output = buffer(pdf);
  pdf.addPage();

  const { left, right, bottom } = pdf.page.margins;
  const width = pdf.page.width - left - right;
  pdf.image(logo, left, 53, { fit: [34, 34] });
  pdf.font('Helvetica-Bold').fontSize(13).fillColor(navy)
    .text('Solomon Rise & Care', left + 46, 64, { lineBreak: false });
  pdf.moveTo(left, 102).lineTo(left + width, 102).lineWidth(2).strokeColor(orange).stroke();
  pdf.font('Helvetica-Bold').fontSize(28).fillColor(navy).text(document.Title, left, 122, { width });
  if (document.PublishedAt) {
    const date = new Date(document.PublishedAt).toLocaleDateString('en-US', {
      month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC',
    });
    pdf.moveDown(0.5).font('Helvetica').fontSize(10).fillColor('#475569').text(date);
  }
  pdf.moveDown(1);

  for (const { text, heading } of newsletterSections(document.NewsletterEmailBody)) {
    pdf.font(heading ? 'Helvetica-Bold' : 'Helvetica').fontSize(heading ? 16 : 11);
    const textOptions = { width, lineGap: heading ? 2 : 4 };
    if (heading && pdf.y + pdf.heightOfString(text, textOptions) + 30 > pdf.page.height - bottom) {
      pdf.addPage();
    }
    pdf.fillColor(heading ? navy : '#273744').text(text, left, pdf.y, textOptions).moveDown(heading ? 0.4 : 0.85);
  }

  const pages = pdf.bufferedPageRange();
  for (let index = 0; index < pages.count; index++) {
    pdf.switchToPage(pages.start + index);
    pdf.rect(0, 0, pdf.page.width, 8).fill(navy);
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
