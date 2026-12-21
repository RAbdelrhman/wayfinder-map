import { describe, expect, it } from 'vitest';
import { canvasData } from './canvasData.js';

describe('optional canvas layout arguments', () => {
  it('does not inherit an omitted outer binding through a shadowing default', () => {
    expect(canvasData("const outer=(flag)=>((flag=[1].length)=>({pages:[{id:flag?'A':'wrong'}]}))(); window.CANVAS=outer();")).toBeNull();
  });
  it('passes the source array to the third map callback argument', () => {
    expect(canvasData("window.CANVAS={pages:['A'].map((id,i,all)=>({id:all?id:'wrong'}))}")?.pages).toEqual([{ id: 'A' }]);
  });
  const helper = 'const page = (id, height=600, boardWidth) => ({ id, height, ...(boardWidth ? {boardWidth} : {}) });';
  it('reads both default and explicit layouts like Studio #188', () => {
    expect(canvasData(helper + 'window.CANVAS = {pages:[page("small"),page("large",800,1200)]};')?.pages)
      .toEqual([{ id: 'small', height: 600 }, { id: 'large', height: 800, boardWidth: 1200 }]);
  });
  it('withholds unknown conditions even when a helper has optional arguments', () => {
    expect(canvasData(helper + 'window.CANVAS = {pages:[page("a"), page("b",700,{}.unknown)]};')).toBeNull();
    expect(canvasData('window.CANVAS = {pages: missing ? [] : [{}]};')).toBeNull();
  });
});
