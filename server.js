// server.js
// Backend minimal pour Punaise : comptes vendeurs (Stripe Connect Express)
// + paiement acheteur avec commission automatique.
//
// Installation :
//   npm install express stripe cors dotenv
//   node server.js
//
// Il te faut un compte Stripe (https://dashboard.stripe.com), activé en mode "Connect".
// Récupère ta clé secrète (Développeurs > Clés API) et mets-la dans un fichier .env :
//   STRIPE_SECRET_KEY=sk_test_...
//   STRIPE_WEBHOOK_SECRET=whsec_...
//   COMMISSION_PERCENT=8
//   FRONTEND_URL=http://localhost:5500   (ou l'URL de ton site une fois hébergé)

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const Stripe = require('stripe');

const stripe = Stripe(process.env.STRIPE_SECRET_KEY);
const COMMISSION_PERCENT = Number(process.env.COMMISSION_PERCENT || 8);
const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5500';

const app = express();
app.use(cors());

// Le webhook a besoin du corps brut (raw), donc on le déclare AVANT express.json()
app.post('/webhook', express.raw({ type: 'application/json' }), handleWebhook);
app.use(express.json());

// ------------------------------------------------------------------
// 1) INSCRIPTION VENDEUR
// Crée un "compte connecté" Stripe pour un vendeur.
// À appeler une seule fois, quand une personne veut commencer à vendre.
// Stocke le "accountId" retourné dans ta base de données, lié à ce vendeur.
// ------------------------------------------------------------------
app.post('/vendeurs/inscription', async (req, res) => {
  try {
    const { email } = req.body; // email du vendeur

    const account = await stripe.accounts.create({
      type: 'express',
      email,
      capabilities: {
        card_payments: { requested: true },
        transfers: { requested: true },
      },
    });

    res.json({ accountId: account.id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// ------------------------------------------------------------------
// 2) LIEN D'ONBOARDING
// Le vendeur doit compléter ses infos bancaires/identité chez Stripe
// avant de pouvoir recevoir de l'argent. On génère un lien à usage unique
// qui l'envoie sur une page Stripe hébergée (tu n'as rien à construire).
// ------------------------------------------------------------------
app.post('/vendeurs/lien-onboarding', async (req, res) => {
  try {
    const { accountId } = req.body;

    const accountLink = await stripe.accountLinks.create({
      account: accountId,
      refresh_url: `${FRONTEND_URL}/onboarding-refresh`,
      return_url: `${FRONTEND_URL}/onboarding-termine`,
      type: 'account_onboarding',
    });

    res.json({ url: accountLink.url });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// ------------------------------------------------------------------
// 3) ACHAT D'UNE ANNONCE
// Crée une session de paiement Stripe Checkout pour un article.
// La commission est prélevée automatiquement via "application_fee_amount",
// et le reste part directement sur le compte du vendeur ("destination").
// ------------------------------------------------------------------
app.post('/achats/session', async (req, res) => {
  try {
    const { titreArticle, prixCHF, vendeurAccountId, annonceId } = req.body;

    const prixCentimes = Math.round(prixCHF * 100);
    const commissionCentimes = Math.round(prixCentimes * (COMMISSION_PERCENT / 100));

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: [
        {
          price_data: {
            currency: 'chf',
            product_data: { name: titreArticle },
            unit_amount: prixCentimes,
          },
          quantity: 1,
        },
      ],
      payment_intent_data: {
        application_fee_amount: commissionCentimes,
        transfer_data: {
          destination: vendeurAccountId,
        },
      },
      metadata: { annonceId },
      success_url: `${FRONTEND_URL}/achat-confirme?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${FRONTEND_URL}/achat-annule`,
    });

    res.json({ url: session.url });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// ------------------------------------------------------------------
// 4) WEBHOOK
// Stripe appelle cette route automatiquement quand un paiement est confirmé.
// C'est ici qu'on doit marquer l'annonce comme "vendue" dans la base de données
// (remplace le console.log par ta vraie logique de base de données).
// ------------------------------------------------------------------
function handleWebhook(req, res) {
  const sig = req.headers['stripe-signature'];
  let event;

  try {
    event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    console.error('Signature webhook invalide :', err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    const annonceId = session.metadata.annonceId;
    // TODO : marquer l'annonce "annonceId" comme vendue dans ta base de données
    console.log(`Annonce ${annonceId} vendue et payée.`);
  }

  res.json({ received: true });
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Serveur Punaise lancé sur le port ${PORT}`));
