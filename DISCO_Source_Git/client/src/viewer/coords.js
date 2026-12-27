import Konva from 'konva';
/** Konva source overlays use display-down coordinates internally.
 * Native pixel-centre/screen transforms live in scienceCoords and presentation.
 */
export function arrayToDisplay(x,y,height) {return {x,y:height-y};}
export function displayToArray(x,y,height) {return {x,y:height-y};}
export function konvaDisplayGroupProps(transform,height=0) {
  const {x,y,k,basis}=transform;
  if(basis) {
    const [a,b,c,d]=basis;
    return new Konva.Transform([a*k,b*k,-c*k,-d*k,x+c*height*k,y+d*height*k]).decompose();
  }
  return {x,y,scaleX:k,scaleY:k};
}
