<img width="1280" height="300" alt="271429a1b1cb41ff1403ed57bd9b1a7d-ezgif com-resize" src="https://github.com/user-attachments/assets/ecf5c127-72d2-47e4-bd76-51abd4ad0a3d" />
﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌﹌
# EscalaPro

Aplicação web para organização de escalas de trabalho com soma automática de carga horária, gestão de múltiplas empresas, geração automática de escala mensal/anual e exportação em calendário PDF pronto para impressão em parede.

## 𐙚Funcionalidades

- ✿**Múltiplas empresas**: tela inicial para criar, editar, duplicar, importar backup (`.json`) e excluir empresas de forma independente.
- ✿**Escala mensal, quinzenal, semanal e anual**: visualização interativa com soma automática de horas, saldo e cobertura diária por turno.
- ✿**Turnos fixos e personalizáveis**: horários de entrada, saída e intervalo configuráveis (Manhã, Tarde, Domingo, Folga, Férias, Atestado e turnos extras).
- ✿**Vínculos e regras avançadas**:
  -  ๋࣭⭑Vínculo unidirecional entre funcionários (acompanhante obrigatório sem travar a âncora);
  -  ๋࣭⭑Cobertura automática de folga;
  -  ๋࣭⭑Bloqueio automático ao atingir o limite de carga horária;
  -  ๋࣭⭑Controle de domingos de folga mínimos no mês e proibição de domingos seguidos;
  -  ๋࣭⭑Limite configurável de dias seguidos trabalhados, dias preferenciais de folga e descanso reduzido opcional por funcionário.
- ✿**Diagnóstico categorizado**: alertas organizados por assunto com sugestões objetivas de correção (*"Resolva dessa forma"*).
- ✿**Calendário PDF para parede**: geração em A4 paisagem com seleção de funcionários visíveis (sem alterar a escala real) e página opcional de resumo da equipe.

⊹₊˚‧︵‿₊୨ᰔ୧₊‿︵‧˚₊⊹

## 𐙚Tecnologias

- React 19 + TypeScript + Vite
- `lucide-react`
- `jspdf` e `jspdf-autotable`

⊹₊˚‧︵‿₊୨ᰔ୧₊‿︵‧˚₊⊹

## 𐙚Como executar localmente

```bash
npm install
npm run dev
```

Para gerar a build de produção:

```bash
npm run build
```

---

© 2026 **mavie**. Todos os direitos reservados.
