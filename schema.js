const SCHEMA = {
  "Categorias": [["id","text"],["nombre","text"],["padreId","text"],["orden","num"],["updatedAt","text"],["eliminado","bool"]],
  "Productos": [["id","text"],["nombre","text"],["categoriaId","text"],["marca","text"],["variedad","text"],["cantidad","num"],["unidad","text"],["talla","text"],["color","text"],["notas","text"],["tienda","text"],["web","text"],["instagram","text"],["direccion","text"],["comprado","bool"],["buscadoEl","text"],["updatedAt","text"],["eliminado","bool"]],
  "Links": [["id","text"],["productoId","text"],["tienda","text"],["url","text"],["variante","text"],["contenidoPack","num"],["unidadPack","text"],["estadoLink","text"],["revisadoEl","text"],["updatedAt","text"],["eliminado","bool"]],
  "Precios": [["id","text"],["linkId","text"],["productoId","text"],["fecha","text"],["precioContado","num"],["precioNormal","num"],["envio","num"],["envioGratisDesde","num"],["retiroDisponible","bool"],["disponible","bool"],["metodo","text"],["evidencia","text"],["estadoRevision","text"],["costoTotal","num"],["modoCosto","text"],["updatedAt","text"],["eliminado","bool"]],
  "Config": [["clave","text"],["valor","text"],["updatedAt","text"],["eliminado","bool"]]
};
