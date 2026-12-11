# Configurar o banco de dados (Supabase)

O app usa o [Supabase](https://supabase.com) (plano gratuito) para login e para a equipe compartilhar músicas, cultos, escala e mural.

## 1. Criar o projeto

1. Crie uma conta em **supabase.com**. Dá para entrar com a conta do GitHub.
2. Clique em **New project**:
   - **Name:** `cifras-do-louvor`
   - **Database password:** gere uma senha e guarde. Ela não vai no app e não precisa ser enviada a ninguém.
   - **Region:** *South America (São Paulo)*
3. Espere uns 2 minutos até o projeto ficar pronto.

## 2. Criar as tabelas

1. No menu lateral, abra **SQL Editor** e clique em **New query**.
2. Cole todo o conteúdo do arquivo [`schema.sql`](schema.sql) e clique em **Run**.
3. Deve aparecer *Success. No rows returned*.

## 3. Login sem depender de e-mail

O plano grátis envia poucos e-mails por hora. Para cadastrar a equipe sem esse limite:

1. Abra **Authentication → Sign In / Providers → Email**.
2. Desligue **Confirm email** e salve.

## 4. Endereço do app

Em **Authentication → URL Configuration**, coloque em **Site URL**:

```
https://ivopires77.github.io/cifras-do-louvor/
```

## 5. Pegar as chaves

Em **Project Settings → API Keys** (ou **Data API**), copie:

- **Project URL**, no formato `https://xxxx.supabase.co`
- a chave **anon / publishable**. Essa chave é feita para ficar no site.

> ⚠️ Nunca compartilhe a chave **service_role / secret** nem a senha do banco.

Essas duas informações vão no arquivo `config.js` do app.
