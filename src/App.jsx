import React, { useState, useCallback } from 'react';
import Map, { NavigationControl, Source, Layer } from 'react-map-gl/maplibre';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

const Map3D = () => {
  const [walls, setWalls] = useState(null);
  const [roofs, setRoofs] = useState(null);

  // --- OUTILS MATHÉMATIQUES ---

  // Génère une couleur hexadécimale aléatoire
  const getRandomColor = () => {
    const letters = '0123456789ABCDEF';
    let color = '#';
    for (let i = 0; i < 6; i++) {
      color += letters[Math.floor(Math.random() * 16)];
    }
    return color;
  };

  // Transforme un segment (Point A -> Point B) en un rectangle fin (Polygone)
  // C'est ce qui donne une épaisseur physique au mur
  const createWallPolygon = (p1, p2, thickness = 0.00001) => {
    const dx = p2[0] - p1[0];
    const dy = p2[1] - p1[1];
    const len = Math.sqrt(dx * dx + dy * dy);
    
    // Calcul du vecteur normal (perpendiculaire)
    const nx = (-dy / len) * thickness;
    const ny = (dx / len) * thickness;

    // On crée les 4 points du rectangle
    return [
      [p1[0] + nx, p1[1] + ny], // Point 1 décalé
      [p2[0] + nx, p2[1] + ny], // Point 2 décalé
      [p2[0] - nx, p2[1] - ny], 
      [p1[0] - nx, p1[1] - ny], 
      [p1[0] + nx, p1[1] + ny]  // Fermeture de la boucle
    ];
  };

  // --- TRAITEMENT DES DONNÉES ---

  const processOverpassData = (data) => {
    const wallFeatures = [];
    const roofFeatures = [];

    data.elements.forEach((element) => {
      if (!element.geometry) return;

      // 1. Nettoyage des coordonnées
      const coords = element.geometry.map(pt => [pt.lon, pt.lat]);
      
      // 2. Calcul de la hauteur
      let height = 12; // Valeur par défaut
      if (element.tags) {
        if (element.tags.height) height = parseFloat(element.tags.height);
        else if (element.tags['building:levels']) height = parseFloat(element.tags['building:levels']) * 3;
      }

      // 3. CRÉATION DU TOIT (Pour fermer le bâtiment)
      roofFeatures.push({
        type: 'Feature',
        properties: { height: height },
        geometry: { type: 'Polygon', coordinates: [coords] }
      });

      // 4. CRÉATION DES MURS (Explosion du polygone)
      // On boucle sur chaque point pour créer un segment vers le point suivant
      for (let i = 0; i < coords.length - 1; i++) {
        const p1 = coords[i];
        const p2 = coords[i + 1];

        // On crée un polygone "mur"
        const wallPoly = createWallPolygon(p1, p2);

        wallFeatures.push({
          type: 'Feature',
          properties: {
            height: height,
            color: getRandomColor() // <--- CHAQUE MUR A SA PROPRE COULEUR ICI
          },
          geometry: {
            type: 'Polygon',
            coordinates: [wallPoly]
          }
        });
      }
    });

    return {
      walls: { type: 'FeatureCollection', features: wallFeatures },
      roofs: { type: 'FeatureCollection', features: roofFeatures }
    };
  };

  // --- APPEL API ---

  const fetchBuildings = useCallback(async (e) => {
    const bounds = e.target.getBounds();
    const zoom = e.target.getZoom();

    // Sécurité performance : on ne charge que si on est proche
    if (zoom < 16) return;

    const s = bounds.getSouth();
    const w = bounds.getWest();
    const n = bounds.getNorth();
    const e_long = bounds.getEast();

    const query = `
      [out:json][timeout:25];
      (
        way["building"](${s},${w},${n},${e_long});
        relation["building"](${s},${w},${n},${e_long});
      );
      out geom;
    `;

    try {
      const response = await fetch('https://overpass-api.de/api/interpreter', {
        method: 'POST',
        body: query
      });
      const data = await response.json();
      
      const processed = processOverpassData(data);
      setWalls(processed.walls);
      setRoofs(processed.roofs);
      
    } catch (error) {
      console.error("Erreur OSM:", error);
    }
  }, []);

  return (
    <div style={{ height: '100vh', width: '100vw' }}>
      <Map
        mapLib={maplibregl}
        initialViewState={{
          longitude: 2.3522,
          latitude: 48.8566,
          zoom: 17, // Zoom initial fort pour bien voir les murs
          pitch: 60,
          bearing: -20
        }}
        onMoveEnd={fetchBuildings}
        onLoad={fetchBuildings}
        
        // Style minimaliste
        mapStyle={{
          version: 8,
          sources: {
            'osm': {
              type: 'raster',
              tiles: ['https://a.tile.openstreetmap.org/{z}/{x}/{y}.png'],
              tileSize: 256,
              attribution: '&copy; OpenStreetMap Contributors'
            }
          },
          layers: [
            {
              id: 'osm-layer',
              type: 'raster',
              source: 'osm',
              minzoom: 0,
              maxzoom: 19
            }
          ]
        }}
        style={{ width: '100%', height: '100%' }}
        maxPitch={85}
      >
        <NavigationControl position="top-right" />

        {/* COUCHE 1 : LES MURS MULTICOLORES */}
        {walls && (
          <Source id="source-walls" type="geojson" data={walls}>
            <Layer
              id="layer-walls"
              type="fill-extrusion"
              paint={{
                // On utilise la propriété 'color' générée pour chaque segment
                'fill-extrusion-color': ['get', 'color'], 
                'fill-extrusion-height': ['get', 'height'],
                'fill-extrusion-base': 0,
                'fill-extrusion-opacity': 1
              }}
            />
          </Source>
        )}

        {/* COUCHE 2 : LES TOITS (Pour fermer le dessus) */}
        {roofs && (
          <Source id="source-roofs" type="geojson" data={roofs}>
            <Layer
              id="layer-roofs"
              type="fill-extrusion"
              paint={{
                'fill-extrusion-color': '#333333', // Toit gris foncé
                // Astuce : Hauteur min = Hauteur max pour faire une plaque plate
                'fill-extrusion-height': ['get', 'height'], 
                'fill-extrusion-base': ['get', 'height'], 
                'fill-extrusion-opacity': 1
              }}
            />
          </Source>
        )}
      </Map>
    </div>
  );
};

export default Map3D;