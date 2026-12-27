import { create } from 'zustand';
import { persist } from 'zustand/middleware';
const keyOf = (id, product) => `${id}:${product}`;
/** Which images move together. Every image follows the others of its disk, and
 * other images of the same sky, until it is released in the Image List. */
const useMatching = create(persist((set) => ({
  free: {},
  setMatched: (id, products, matched) => set((s) => {
    const free = { ...s.free };
    for (const product of products) if (matched) delete free[keyOf(id, product)]; else free[keyOf(id, product)] = true;
    return { free };
  }),
}), { name: 'disco-matching' }));
/** Radius and azimuth have no common pan or zoom: the polar map shares only the cursor. */
export const isMatched = (free, id, product) => !free[keyOf(id, product)];
export default useMatching;
