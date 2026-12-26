import { defineFeature } from '@/app/feature';
import { setMediaOpener } from '@/ui/media-opener';

/**
 * Pictures and video. The viewer needs no import: every MediaGrid without its own onOpen opens it.
 * Composers call prepareMedia(file) from '@/features/media/prepare' before uploading.
 */
setMediaOpener((media, index, from) => void import('./Viewer').then((m) => m.openViewer(media, index, from), () => undefined));

export default defineFeature({ id: 'media', routes: [] });
