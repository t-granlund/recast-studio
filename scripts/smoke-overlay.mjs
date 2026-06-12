import { applyOverlay } from '../lib/overlay.js';
applyOverlay({
  inputVideo: 'output/raw.mp4',
  logoPath: '/home/user/.recast-studio/brands/deltacrown.com/logo.png',
  brandColor: '#1A1A1A',
  accentColor: '#C9A961',
  title: 'Delta Crown Extensions',
  subtitle: 'Premium Hair Extension Salon · Colorado Springs',
  outroTitle: 'deltacrown.com',
  outroSubtitle: 'Now Franchising',
  audioPath: 'output/narration.wav',
  outputVideo: 'output/delta-crown-brand.mp4',
});
console.log('Overlay done');
