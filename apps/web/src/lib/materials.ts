export interface Material {
  id: string;
  name: string;
  /** kg/m³ */
  density: number;
  /** mm */
  thicknesses: number[];
  /** [length, width] in mm */
  sheets: [number, number][];
  grain: boolean;
  cost: string;
  acoustic: string;
  notes: string;
}

const files = import.meta.glob<{ materials: Material[] }>('../../../../data/materials.json', {
  eager: true,
  import: 'default',
});

export const MATERIALS: Material[] = Object.values(files)[0]?.materials ?? [];

export function material(id: string | undefined): Material | undefined {
  return MATERIALS.find((m) => m.id === id);
}
