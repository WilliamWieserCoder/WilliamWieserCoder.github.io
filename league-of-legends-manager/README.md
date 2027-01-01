# League of Legends Manager

Manager de League of Legends com as organizações do CBLOL. O draft é o coração do jogo: primeiro o draft de coach, depois o snake draft de pro players monta os elencos da temporada, e cada partida se decide no draft de campeões, com bans, picks e sinergias conhecidas valendo bônus — e o overall é vivo: a forma de cada player sobe e desce com o desempenho a cada rodada.

**Jogar:** https://williamwiesercoder.github.io/league-of-legends-manager/

## Como funciona

- **10 organizações do CBLOL** com as logos oficiais: LOUD, paiN Gaming, FURIA, RED Canids, Vivo Keyd Stars, Fluxo W7M, LØS, KaBuM! Esports, INTZ e Liberty.
- **Draft de coach** como primeira escolha da temporada: pool de 20 coaches reais do cenário brasileiro/CBLOL (Stardust, Peter Dun, Xero, Abaxial, Maestro, Raise, Turtle, Sarkis, Von, Aoshi, Sephis, Enatron, tockers, Coelho, Thinkcard, Smiley, Shini, furyz, Samyy e Kalec), cada um com overall e mentalidade — criativo de draft, disciplinado/scaling, foco em objetivos ou agressivo/early game. Uma rodada na ordem inicial, sem inverter; a IA compete e pode roubar o coach desejado. O overall entra na força do time (componente “Coach” na decomposição), a mentalidade dá bônus quando a composição combina com o estilo (selo do coach) e pesa nas estatísticas da partida. Save antigo sem coach recebe coaches livres sem perder a temporada.
- **Snake draft de players** no início de cada temporada: pool de 115 pro players conhecidos do cenário brasileiro, 23 por rota, cada um com overall e pool de 3 campeões assinatura — os 3 campeões mais jogados da carreira de cada player na rota dele, conferidos nas estatísticas oficiais da Leaguepedia (refino de fidelidade da 0.6, com 114 pools corrigidos). A IA monta os outros 9 elencos competindo pelos mesmos nomes. No draft de coach e no de players, cada pick adversário aparece em destaque na hora (logo do time, nome, rota/mentalidade e overall), com registro dos últimos picks dos adversários. A velocidade padrão ao abrir draft e partida é normal (1x); o botão alterna para 2x. Coach não é player: tockers, Shini e Smiley estão só no pool de coaches e nunca aparecem como player disponível.
- **Overall vivo (forma):** o overall base não muda e é o que aparece no draft de players, mas a forma de cada player sobe e desce um pouquinho a cada partida conforme o desempenho (KDA, participação em abates, dano, MVP; partida apagada e derrota pesada derrubam), no máximo 4 pontos acima ou abaixo do base, com retorno gradual ao base. O overall atual aparece em destaque com setinha verde/vermelha (▲/▼) no elenco, na classificação e nos quadros do draft, vale na força do time para todos os 10 times (inclusive jogos IA×IA e playoffs) e zera na virada de temporada. Save antigo entra com forma 0.
- **Draft de campeões competitivo** em 20 passos, lado azul e lado vermelho, com 173 campeões do patch 16.24.1. Campeão não tem overall: a força vem do player, da sinergia, da composição e do matchup.
- **Sinergias conhecidas** valendo bônus no draft, com decomposição da força dos dois lados e avisos de composição.
- **Liga de 10 times** em turno e returno, 18 rodadas, classificação por vitórias e saldo de abates.
- **Playoffs** com os 4 primeiros com semifinal em MD3 e final em MD5, draft novo a cada jogo da série.
- **Histórico de temporadas** preservado e salvamento automático no navegador, até no meio do draft.
- **Encerrar carreira** pelo menu principal: com confirmação, apaga a carreira salva e volta para a escolha da organização, para começar do zero com outro time.

## Tecnologia

HTML, CSS e JavaScript puro, sem build. Dados do jogo em `data.js`, logos e mini-artes embutidas em `assets.js`, motor e interface em `app.js`. Publicado com GitHub Pages.

Projeto de fã, sem afiliação com a Riot Games. League of Legends e CBLOL pertencem aos seus respectivos donos.

Criado por WilliamWieserCoder
