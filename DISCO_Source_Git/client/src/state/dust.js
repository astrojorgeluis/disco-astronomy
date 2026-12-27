import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { DUST } from '../viewer/dust';

/** Assumptions for every disk, and what each file needs: its distance and, without one, its frequency. */
export const useDust = create(persist(() => ({ ...DUST, files: {} }), { name: 'disco-dust-v1' }));
