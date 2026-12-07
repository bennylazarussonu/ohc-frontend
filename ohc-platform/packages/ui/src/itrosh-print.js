const plexUrl = new URL('./assets/ibm-plex-sans/ibm-plex-sans-latin-400.woff2', import.meta.url).href;
export const itroshPrintStyle = `
@font-face { font-family:'IBM Plex Sans';font-style:normal;font-weight:400 600;font-display:swap;src:url('${plexUrl}') format('woff2'); }
body,.procurement-paper { font-family:'IBM Plex Sans',Arial,sans-serif;font-variant-numeric:tabular-nums;color:#172534; }
.certificate-pages { color:#172534; }
.certificate-section header,.procurement-paper header { border-bottom-color:#0A1F44; }
:is(.certificate-section,.procurement-paper,.quotation-paper) .organisation-report-letterhead { margin:0 0 2mm;break-inside:avoid; }
:is(.certificate-section,.procurement-paper,.quotation-paper) .organisation-report-letterhead img { display:block;width:100%;height:auto;max-height:24mm;object-fit:contain;object-position:left center;margin:0; }
:is(.certificate-section,.procurement-paper,.quotation-paper) .report-organisation-name { margin:1mm 0 0;font-size:8pt;font-weight:600; }
`;
