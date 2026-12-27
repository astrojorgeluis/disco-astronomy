/** Rendering follows the focused viewport; viewers keep following Image List.
 * Explicit image bindings take precedence over either selection. */
export function widgetImageId(component, config, activeImageId, focusedImageId) {
  return config.imageId || (component === 'render' ? focusedImageId : null) || activeImageId;
}

/** A focused pane can choose a product only within the widget's own image. */
export function widgetProduct(config, imageId, focusedImageId, focusedProduct, products) {
  return config.product || (focusedImageId === imageId && products?.[focusedProduct] ? focusedProduct : 'data');
}
