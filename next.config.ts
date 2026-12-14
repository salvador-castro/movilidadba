import type { NextConfig } from "next";

// Las rutas de ruteo leen datasets de public/ con fs en el servidor.
// El file tracing no detecta esas lecturas dinámicas, así que se declaran
// explícitamente para que viajen en el bundle de cada función (Vercel).
const SUBTE_PREMETRO = [
  "./public/datasets/subte/estaciones_de_subte.geojson",
  "./public/datasets/subte/red_subte.geojson",
  "./public/datasets/premetro/estaciones.geojson",
  "./public/datasets/premetro/red.geojson",
];

const nextConfig: NextConfig = {
  experimental: {
    agentUpgrade: false,
  },
  // /api/ruta/estaciones arma rutas con path.join sobre public/datasets y el
  // tracer termina incluyendo la carpeta entera (7,5 MB de colectivos incluidos).
  outputFileTracingExcludes: {
    "/api/ruta/estaciones": [
      "./public/datasets/colectivos/**",
      "./public/datasets/trenes/**",
      "./public/datasets/ciclovias/**",
      "./public/datasets/taxis/**",
      "./public/datasets/estacionesBicicletas/**",
      "./public/datasets/barrios/**",
      "./public/datasets/subte/estaciones-accesibles.csv",
    ],
  },
  outputFileTracingIncludes: {
    "/api/ruta/estaciones": [...SUBTE_PREMETRO, "./public/datasets/subte/frecuencia_subte.csv"],
    "/api/ruta/tren": ["./public/datasets/trenes/recorridos.json"],
    "/api/ruta/colectivo": ["./public/datasets/colectivos/recorridos.json"],
  },
};

export default nextConfig;
