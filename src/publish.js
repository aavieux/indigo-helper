// Putting an approved video on the product's page in the shop.
//
// PLACEHOLDER. Magento shows product videos only as a YouTube or Vimeo link, and the shop's
// video player is not connected yet. When it is, this is the one place to add the upload of
// the video and the Magento step (the product in the admin: Images and Videos > Add Video).
// The video tab calls this after the approved video has been saved to Downloads.

/**
 * @param {object} video the approved video record (video: Blob, sku, productId, approvedAs, ...)
 * @returns {Promise<{ done: boolean, message: string }>} whether the video is now on the shop, and what to tell the admin
 */
export async function publishToShop(video) { // eslint-disable-line no-unused-vars
  return {
    done: false,
    message: 'Качването в сайта ще бъде добавено, когато видео плейърът бъде свързан.',
  };
}
