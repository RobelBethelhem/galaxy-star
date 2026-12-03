'use client';
/** @jsxImportSource @/lib/copy */
// The property page's shared state (Property.dc.html `this.state.unit`): the unit type chosen in the picker or the
// floor-plan tabs (the design's two controls share it), the villa/townhouse floor shown, and whether the visitor chose
// a plan tab (the enquiry then attaches that floor plan). One provider around the main column and the enquiry panel;
// a context renders no DOM.
import { createContext, use, useMemo, useState, type ReactNode } from 'react';
import type { PropertyUnit } from '@/lib/site/property-page';

export type PropertyState = {
  listingId: string;
  units: PropertyUnit[];
  /** Index in `units` */
  unit: number;
  /** The floor shown when the unit type has one plan per floor */
  floor: number;
  /** The visitor picked a floor-plan tab (the enquiry sends its floorPlanId) */
  planChosen: boolean;
  pickUnit: (index: number, fromPlanTab?: boolean) => void;
  pickFloor: (index: number) => void;
};

const PropertyContext = createContext<PropertyState | null>(null);

export function useProperty(): PropertyState {
  const ctx = use(PropertyContext);
  if (!ctx) throw new Error('useProperty() outside <PropertyProvider>');
  return ctx;
}

export function PropertyProvider({
  listingId,
  units,
  unitIndex,
  children,
}: {
  listingId: string;
  units: PropertyUnit[];
  unitIndex: number;
  children: ReactNode;
}) {
  const [state, setState] = useState({ unit: unitIndex, floor: 0, planChosen: false });
  const value = useMemo(
    (): PropertyState => ({
      listingId,
      units,
      ...state,
      pickUnit: (unit, fromPlanTab = false) =>
        setState((s) => ({ unit, floor: 0, planChosen: fromPlanTab || (s.planChosen && s.unit === unit) })),
      pickFloor: (floor) => setState((s) => ({ ...s, floor, planChosen: true })),
    }),
    [listingId, units, state],
  );
  return <PropertyContext value={value}>{children}</PropertyContext>;
}

/** The chosen unit type and the plan shown for it (its only plan, or the chosen floor). */
export function useChosenUnit() {
  const p = useProperty();
  const unit = p.units[p.unit] ?? p.units[0]!;
  const floors = unit.plans.length > 1;
  const plan = unit.plans[floors ? Math.min(p.floor, unit.plans.length - 1) : 0];
  return { ...p, chosen: unit, floors, plan };
}
