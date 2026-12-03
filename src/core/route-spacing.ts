export const routeSpacing = 20
export const dfdRouteSpacing = 24

export function preferredRouteSpacing(type?: string) {
  return type === 'dfd' ? dfdRouteSpacing : routeSpacing
}
