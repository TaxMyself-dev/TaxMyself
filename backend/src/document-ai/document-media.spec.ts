import sharp = require('sharp');
import { orientedImage, renderForRetry } from './document-media';
import PDFDocument = require('pdfkit');

describe('bounded document media', () => {
  it('keeps upright bytes and corrects EXIF with lossless output', async () => {
    const base=sharp({create:{width:20,height:40,channels:3,background:'white'}});
    const original=await base.clone().jpeg().toBuffer();
    expect((await orientedImage(original,'image/jpeg')).bytes).toBe(original);
    const rotated=await base.clone().withMetadata({orientation:6}).jpeg().toBuffer();
    const output=await orientedImage(rotated,'image/jpeg');
    expect(await sharp(output.bytes).metadata()).toMatchObject({width:40,height:20,format:'png'});
  });
  it('rejects over-budget render requests',async()=>{
    await expect(renderForRetry(Buffer.from('test'),6)).rejects.toThrow('PDF_RENDER_LIMIT');
  });
  it('renders every page of an inspected synthetic PDF without the broken text layer',async()=>{
    const doc=new PDFDocument();
    const chunks:Buffer[]=[];
    doc.on('data',chunk=>chunks.push(chunk));
    const done=new Promise<void>(resolve=>doc.on('end',resolve));
    doc.text('invoice').addPage().text('total').end();
    await done;
    const images=await renderForRetry(Buffer.concat(chunks),2);
    expect(images).toHaveLength(2);
    expect(images[0].equals(images[1])).toBe(false);
  });
});
