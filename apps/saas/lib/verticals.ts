// Rubros, plantillas y módulos: la fuente única vive en @takeasygo/business
// (packages/business/src/verticals.ts) porque el Sync también la usa para
// decidir qué ve el POS. Este archivo solo la reexporta.
export {
  MODULE_KEYS,
  MODULE_LABELS,
  STOREFRONT_TEMPLATES,
  VERTICALS,
  DEFAULT_VERTICAL_ID,
  CATALOG_FLAG,
  getVertical,
  isVerticalId,
  isStorefrontTemplateId,
  isModuleKey,
  resolveModules,
  hasModule,
  resolveStorefrontTemplate,
  normalizeVerticalSelection,
  type ModuleKey,
  type StorefrontTemplateId,
  type Vertical,
  type ModuleOverrides,
  type VerticalTenant,
} from '@takeasygo/business'
