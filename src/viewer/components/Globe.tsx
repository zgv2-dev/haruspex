import 'cesium/Build/Cesium/Widgets/widgets.css';
import {
  ArcType,
  Cartesian3,
  Color,
  ColorMaterialProperty,
  CallbackProperty,
  EllipsoidTerrainProvider,
  HeadingPitchRange,
  ImageryLayer,
  Math as CMath,
  PolylineDashMaterialProperty,
  BoundingSphere,
  UrlTemplateImageryProvider,
  Viewer,
  type Entity,
} from 'cesium';
import { createEffect, on, onCleanup, onMount } from 'solid-js';
import type { TrackPt } from './ViewerParts.tsx';

// The flight on a globe: the track lifted by its height above home, a curtain down to the ground under it so the
// climbs and descents read at a glance, flown-so-far bright, the cursor as a dot with a drop line.
// No terrain model: the ground is the ellipsoid, and heights are the FC's relative altitude (above home), so the
// curtain's foot is home's level, not the real ground under each point.

const BASE = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}';
const REF = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}';

const cursorIndex = (pts: TrackPt[], t: number) => {
  let lo = 0, hi = pts.length - 1, i = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (pts[mid]!.at <= t) (i = mid), (lo = mid + 1);
    else hi = mid - 1;
  }
  return Math.max(0, i);
};

export function Globe(props: { pts: TrackPt[]; t: number; color: string; dot: string; exaggerate: number }) {
  let el!: HTMLDivElement;
  let viewer: Viewer | undefined;
  let entities: Entity[] = [];
  let fitted = false;
  // read by the callback properties every frame, so moving the cursor needs no entity rebuild
  let positions: Cartesian3[] = [];
  let ground: Cartesian3[] = [];
  let at = 0;

  onMount(() => {
    viewer = new Viewer(el, {
      baseLayer: new ImageryLayer(new UrlTemplateImageryProvider({ url: BASE, maximumLevel: 16, credit: 'Esri, HERE, Garmin, © OpenStreetMap contributors' })),
      terrainProvider: new EllipsoidTerrainProvider(),
      animation: false,
      timeline: false,
      baseLayerPicker: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      navigationHelpButton: false,
      fullscreenButton: false,
      infoBox: false,
      selectionIndicator: false,
      requestRenderMode: true,
      maximumRenderTimeChange: Infinity,
    });
    viewer.imageryLayers.addImageryProvider(new UrlTemplateImageryProvider({ url: REF, maximumLevel: 16 })).alpha = 0.85;
    // the 2D map darkens its tiles with a CSS filter; a filter on this canvas would tint the track too, so the layers do it
    for (let i = 0; i < viewer.imageryLayers.length; i++) {
      const layer = viewer.imageryLayers.get(i);
      layer.brightness = 0.6;
      layer.contrast = 1.35;
      layer.saturation = 0;
    }
    const scene = viewer.scene;
    scene.backgroundColor = Color.fromCssColorString('#050605');
    scene.globe.baseColor = Color.fromCssColorString('#0b0e0a');
    scene.globe.showGroundAtmosphere = false;
    if (scene.skyAtmosphere) scene.skyAtmosphere.show = false;
    if (scene.skyBox) scene.skyBox.show = false;
    if (scene.sun) scene.sun.show = false;
    if (scene.moon) scene.moon.show = false;
    scene.fog.enabled = false;
    scene.globe.depthTestAgainstTerrain = false;
    scene.screenSpaceCameraController.minimumZoomDistance = 30;
    viewer.camera.setView({ destination: Cartesian3.fromDegrees(31.5, 49.0, 2_500_000) });
  });

  const build = () => {
    if (!viewer) return;
    const pts = props.pts, k = props.exaggerate;
    for (const e of entities) viewer.entities.remove(e);
    entities = [];
    positions = pts.map((p) => Cartesian3.fromDegrees(p.lon, p.lat, Math.max(0, (p.alt ?? 0) * k)));
    ground = pts.map((p) => Cartesian3.fromDegrees(p.lon, p.lat, 0));
    if (positions.length < 2) return viewer.scene.requestRender();
    const lime = Color.fromCssColorString(props.color);
    const flown = new CallbackProperty(() => positions.slice(0, at + 1), false);
    const ahead = new CallbackProperty(() => positions.slice(at), false);
    const add = (e: Entity.ConstructorOptions) => entities.push(viewer!.entities.add(e));
    // curtain: one wall over the whole flight, faint, its top edge is the track
    add({ wall: { positions, minimumHeights: positions.map(() => 0), material: lime.withAlpha(0.1), outline: false } });
    add({ polyline: { positions: ahead, width: 1.5, arcType: ArcType.NONE, material: lime.withAlpha(0.35) } });
    add({ polyline: { positions: flown, width: 2.5, arcType: ArcType.NONE, material: lime } });
    // the track's shadow on the ground, so the height between them shows from any angle
    add({ polyline: { positions: ground, width: 1, clampToGround: false, arcType: ArcType.NONE, material: new PolylineDashMaterialProperty({ color: Color.WHITE.withAlpha(0.25), dashLength: 10 }) } });
    add({
      polyline: { positions: new CallbackProperty(() => [ground[at]!, positions[at]!], false), width: 1, arcType: ArcType.NONE, material: new ColorMaterialProperty(Color.WHITE.withAlpha(0.7)) },
    });
    add({ position: new CallbackProperty(() => positions[at]!, false) as never, point: { pixelSize: 9, color: Color.fromCssColorString(props.dot), outlineColor: Color.fromCssColorString('#070908'), outlineWidth: 2 } });
    if (!fitted) {
      fitted = true;
      const sphere = BoundingSphere.fromPoints(positions);
      viewer.camera.flyToBoundingSphere(sphere, { offset: new HeadingPitchRange(CMath.toRadians(20), CMath.toRadians(-32), sphere.radius * 2.6), duration: 0 });
    }
    viewer.scene.requestRender();
  };

  createEffect(on(() => [props.pts, props.exaggerate] as const, build));
  createEffect(() => {
    at = Math.min(cursorIndex(props.pts, props.t), Math.max(0, positions.length - 1));
    viewer?.scene.requestRender();
  });

  onCleanup(() => viewer?.destroy());
  return <div ref={el} class="map nv-map nv-globe" />;
}
