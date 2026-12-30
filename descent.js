// Trial layout only. Both routers prefer a short approach above the child
// so the siblings can share as much of the lower lane as possible.
export function returnCost(x,from,to){
  return Math.abs(x-from)+2*Math.abs(to-x);
}

// Separated spouses meet in the gutter. Keep their junction at the middle
// unless a crossing there would look like another parent or another child.
export function descentJunction(a,b,occupied){
  const mid=(a+b)/2,limit=Math.abs(a-b)/2-8;
  for(let d=0;d<=limit;d+=8){
    if(!occupied(mid+d))return mid+d;
    if(d&&!occupied(mid-d))return mid-d;
  }
  return mid;
}

// Remove only redundant stops on a straight run. A crossing at such a
// stop must still get a bridge. Keep elbows, reversals and both ports.
export function straightRuns(points){
  const result=[];
  for(const p of points){
    const b=result.at(-1),a=result.at(-2);
    if(b&&b[0]===p[0]&&b[1]===p[1])continue;
    if(a&&((a[0]===b[0]&&b[0]===p[0]&&(b[1]-a[1])*(p[1]-b[1])>0)||
           (a[1]===b[1]&&b[1]===p[1]&&(b[0]-a[0])*(p[0]-b[0])>0)))result.pop();
    result.push(p);
  }
  return result;
}
