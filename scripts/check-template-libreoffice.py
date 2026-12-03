"""
Verificación opcional de la planilla modelo con LibreOffice (headless):
abre public/planilla-modelo-territorios.xlsx, escribe valores válidos e
inválidos en la hoja "Carga" y usa "Marcar datos no válidos" (showInvalid)
para comprobar que las listas desplegables realmente se resuelven.

  python3 scripts/check-template-libreoffice.py

Necesita LibreOffice y el módulo uno (python3-uno).
"""
import os, subprocess, sys, time, uno
from com.sun.star.beans import PropertyValue

ruta = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'public', 'planilla-modelo-territorios.xlsx'))
perfil = 'file:///tmp/lo-check-perfil'
proc = subprocess.Popen(['soffice', '--headless', '--norestore', f'-env:UserInstallation={perfil}',
                         '--accept=socket,host=localhost,port=2099;urp;'],
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    local = uno.getComponentContext()
    resolver = local.ServiceManager.createInstanceWithContext('com.sun.star.bridge.UnoUrlResolver', local)
    for _ in range(60):
        try:
            ctx = resolver.resolve('uno:socket,host=localhost,port=2099;urp;StarOffice.ComponentContext')
            break
        except Exception:
            time.sleep(0.5)
    else:
        sys.exit('No se pudo conectar con LibreOffice')
    desktop = ctx.ServiceManager.createInstanceWithContext('com.sun.star.frame.Desktop', ctx)
    p = PropertyValue(); p.Name = 'Hidden'; p.Value = True
    doc = desktop.loadComponentFromURL(uno.systemPathToFileUrl(ruta), '_blank', 0, (p,))
    hoja = doc.Sheets.getByName('Carga')
    # Las filas de ejemplo tienen varias categorías (válido para la app, no para la lista): se vacían
    print('Filas de ejemplo con datos no válidos para la lista:', hoja.showInvalid())
    hoja.clearArrows()
    hoja.getCellRangeByName('A2:H4').clearContents(1 | 2 | 4 | 16)
    fallas = 0

    def probar(col, valor, valido, numero=False):
        global fallas
        celda = hoja.getCellRangeByName(f'{col}10')
        if numero: celda.setValue(valor)
        else: celda.setString(valor)
        invalido = hoja.showInvalid()
        hoja.clearArrows()
        celda.setString('')
        ok = invalido != valido
        fallas += 0 if ok else 1
        print(('OK   ' if ok else 'FALLA'), f'{col}: {valor!r} ->', 'válido' if not invalido else 'no válido')

    probar('C', 'Merlo (Merlo, Buenos Aires)', True)
    probar('C', 'Merlo (Junín, San Luis)', True)
    probar('C', 'Partido de Merlo (Buenos Aires)', True)
    probar('C', 'Palermo (Comuna 14, CABA)', True)
    probar('C', 'Provincia de San Luis', True)
    probar('C', 'Merlo', False)
    probar('C', 'Mar del Plata', False)
    probar('B', 'AMBA', True)
    probar('B', 'Uruguay', False)
    probar('D', 'Informe', True)
    probar('D', 'Cualquier cosa', False)
    probar('E', 46096, True, numero=True)   # 15/03/2026
    probar('E', 'mañana', False)
    doc.close(True)
    print('Sin fallas' if not fallas else f'{fallas} fallas')
    sys.exit(1 if fallas else 0)
finally:
    proc.terminate()
