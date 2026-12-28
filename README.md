# Sistema de Parecer Técnico Ambiental (online)

Sistema web para elaborar pareceres técnicos ambientais (Modelo I e Modelo II) e gerar o documento Word.
Agora **100% online**: todos os cadastros ficam no **Supabase**, o código fica no **GitHub** e o site roda no **GitHub Pages**.
Nada de cadastro é guardado no navegador.

```
index.html          sistema (telas, formulários e geração do Word)
js/config.js        >>> você edita: URL e chave pública do Supabase
js/pt.js            login, Salvar, lista de pareceres, exclusão, fotos
css/pt.css          estilos da integração
vendor/             bibliotecas (Supabase JS e JSZip), sem depender de CDN
supabase/setup.sql  tabelas, regras de segurança e bucket de fotos
```

## Como funciona

| Ação | O que acontece |
|---|---|
| **Salvar** | grava (ou atualiza) o parecer na tabela `pareceres`; fotos vão para o Storage privado; aparece a confirmação "✔ Parecer salvo com sucesso no Supabase" |
| **Pareceres salvos** | lista, busca (nº do processo, requerente, município), abre para editar ou exclui |
| **Gerar** | monta o .docx no seu navegador a partir do que está na tela (salvo ou não) |
| **Novo parecer** (botão "Limpar tudo…") | limpa a tela e começa um registro novo; não apaga nada do banco |
| `Ctrl+S` | atalho para Salvar |

O sistema avisa se você tentar fechar a página com alterações não salvas.
Só o **Nº do processo** é obrigatório para salvar, então dá para guardar rascunhos.

---

## Passo a passo de instalação

### 1. Criar o projeto no Supabase
1. Acesse <https://supabase.com>, entre e clique em **New project**.
2. Escolha nome, região (ex.: *South America – São Paulo*) e uma senha forte para o banco. Guarde essa senha.

### 2. Criar tabelas, segurança e bucket de fotos
1. No painel do projeto: **SQL Editor → New query**.
2. Abra o arquivo `supabase/setup.sql`, copie **tudo**, cole e clique em **Run**.
   Pode rodar mais de uma vez sem problema.

Isso cria:
- `pareceres` (um registro por parecer; os campos completos ficam em `dados`)
- `parecer_fotos` (até 12 fotos por parecer, com legenda)
- o bucket **privado** `parecer-fotos`
- as regras **RLS**: cada usuário só enxerga/edita/exclui os **próprios** pareceres; sem login não se acessa nada.

### 3. Criar os usuários (login)
1. **Authentication → Users → Add user → Create new user**.
2. Informe e-mail e senha e marque **Auto Confirm User**. Repita para cada pessoa.
3. **Authentication → Sign In / Providers** (ou *Settings*): **desligue "Allow new users to sign up"**,
   para que só quem você cadastrou consiga entrar.

> O login antigo (`admin` com senha dentro do HTML) foi removido: o código da senha ficava visível
> para qualquer pessoa que abrisse o código-fonte da página. Agora o login é feito pelo Supabase Auth.

### 4. Conectar o site ao Supabase
1. **Project Settings → API** (ou *API Keys*): copie a **Project URL** e a chave **anon / public**
   (nos projetos novos pode aparecer como *publishable key*, `sb_publishable_…`; funciona do mesmo jeito).
2. Abra `js/config.js` e preencha `SUPABASE_URL` e `SUPABASE_ANON_KEY`.

> **Nunca** use a chave `service_role` aqui. A chave *anon* é pública por natureza; a proteção dos dados
> vem do login + RLS. Por isso o repositório pode ser público com segurança, desde que não contenha a `service_role`.

### 5. Subir o código no GitHub
Crie um repositório vazio em <https://github.com/new> (ex.: `parecer-tecnico-ambiental`) e, na pasta do projeto:

```bash
git remote add origin https://github.com/SEU-USUARIO/parecer-tecnico-ambiental.git
git push -u origin main
```
(Se preferir sem terminal: no GitHub, **Add file → Upload files** e envie todos os arquivos e pastas.)

### 6. Publicar o site (GitHub Pages)
1. No repositório: **Settings → Pages**.
2. *Source*: **Deploy from a branch** → branch `main`, pasta `/ (root)` → **Save**.
3. Em alguns minutos o endereço aparece: `https://SEU-USUARIO.github.io/parecer-tecnico-ambiental/`.
4. No Supabase: **Authentication → URL Configuration** → coloque esse endereço em **Site URL**.

Pronto: acesse de qualquer computador ou celular, entre com e-mail e senha, e os dados ficam no Supabase.

### 7. Teste rápido
1. Entre, preencha o Nº do processo e alguns campos, clique **Salvar** → deve aparecer a confirmação.
2. Atualize a página (F5), entre de novo, clique **Pareceres salvos** → **Abrir** → os dados voltam.
3. No Supabase, **Table Editor → pareceres** mostra o registro.

---

## Segurança — resumo
- Dados e fotos só são acessíveis por usuários logados, e cada um só vê os seus (RLS no banco **e** no Storage).
- Fotos em bucket privado, limitado a JPEG de até 5 MB, em pastas `usuario/parecer/foto_n.jpg`.
- O dono de um registro não pode ser trocado, e ninguém grava em nome de outro usuário.
- Cadastro público desativado (passo 3). Para trocar a senha de alguém: *Authentication → Users*.
- A sessão de login fica só na aba do navegador (`sessionStorage`; some ao fechar a aba). Se quiser que
  **nada** fique no navegador, troque `SESSAO` para `"memory"` em `js/config.js` (o F5 passa a pedir login).

### Quer que todos os técnicos vejam todos os pareceres?
Por padrão cada pessoa vê só o que criou. Para compartilhar entre a equipe, no SQL Editor:

```sql
drop policy "pareceres_select_own" on public.pareceres;
create policy "pareceres_select_team" on public.pareceres for select to authenticated using (true);
drop policy "pareceres_update_own" on public.pareceres;
create policy "pareceres_update_team" on public.pareceres for update to authenticated using (true) with check (true);
drop policy "fotos_select_own" on public.parecer_fotos;
create policy "fotos_select_team" on public.parecer_fotos for select to authenticated using (true);
drop policy "fotos_storage_select_own" on storage.objects;
create policy "fotos_storage_select_team" on storage.objects for select to authenticated using (bucket_id = 'parecer-fotos');
```
(Para a equipe também **editar** fotos de colegas, ajuste igualmente as políticas de insert/update/delete de `parecer_fotos` e do Storage.)

## Observações
- Backups: no plano gratuito do Supabase não há backup automático diário; exporte periodicamente
  (*Table Editor → Export* ou *Database → Backups*, conforme o plano). Projetos gratuitos podem ser pausados por inatividade.
- Atualizar o sistema depois: edite os arquivos, `git commit` e `git push`; o GitHub Pages republica sozinho.
