const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

const STRIPE_KEY = process.env.STRIPE_SECRET_KEY || 'sk_test_placeholder';
let stripe = null;
try { stripe = require('stripe')(STRIPE_KEY); } catch { }

app.use(cors());
app.use(express.json());
app.use(express.static('public'));
app.use('/uploads', express.static('uploads'));

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'pages'));

function readJSON(file) {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'data', file + '.json'), 'utf8')); }
  catch { return []; }
}
function writeJSON(file, data) {
  fs.writeFileSync(path.join(__dirname, 'data', file + '.json'), JSON.stringify(data, null, 2));
}

// ============ PAGES ============
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));

app.get('/shop', (req, res) => {
  const products = readJSON('products');
  const category = req.query.category;
  const filtered = category ? products.filter(p => p.category === category) : products;
  res.render('shop', { products: filtered, categories: [...new Set(products.map(p => p.category))], activeCategory: category || 'all' });
});

app.get('/product/:id', (req, res) => {
  const products = readJSON('products');
  const product = products.find(p => p.id === req.params.id);
  if (!product) return res.status(404).send('Product not found');
  const reviews = readJSON('reviews').filter(r => r.productId === req.params.id);
  res.render('product', { product, reviews });
});

app.get('/cart', (req, res) => res.sendFile(path.join(__dirname, 'pages', 'cart.html')));
app.get('/checkout', (req, res) => res.sendFile(path.join(__dirname, 'pages', 'checkout.html')));
app.get('/quiz', (req, res) => res.sendFile(path.join(__dirname, 'pages', 'quiz.html')));
app.get('/subscription', (req, res) => {
  const products = readJSON('products').filter(p => p.isSubscription);
  res.render('subscription', { products });
});
app.get('/reviews', (req, res) => {
  const reviews = readJSON('reviews');
  const products = readJSON('products');
  res.render('reviews', { reviews, products });
});
app.get('/order-confirmation', (req, res) => res.sendFile(path.join(__dirname, 'pages', 'order-confirmation.html')));

// ============ API: Products ============
app.get('/api/products', (req, res) => {
  const products = readJSON('products');
  const { category } = req.query;
  res.json(category ? products.filter(p => p.category === category) : products);
});

app.get('/api/products/:id', (req, res) => {
  const product = readJSON('products').find(p => p.id === req.params.id);
  if (!product) return res.status(404).json({ error: 'Not found' });
  res.json(product);
});

// ============ API: Cart ============
app.post('/api/cart/calculate', (req, res) => {
  const { items } = req.body;
  if (!items || !items.length) return res.json({ subtotal: 0, shipping: 0, discount: 0, total: 0, items: [] });
  const products = readJSON('products');
  let subtotal = 0;
  const enriched = items.map(item => {
    const product = products.find(p => p.id === item.productId);
    if (!product) return null;
    const price = item.isSubscription && product.subscriptionPrice ? product.subscriptionPrice : product.price;
    const lineTotal = price * item.quantity;
    subtotal += lineTotal;
    return { ...item, product, unitPrice: price, lineTotal };
  }).filter(Boolean);
  const shipping = subtotal >= 50 ? 0 : 5.99;
  res.json({ subtotal: Math.round(subtotal * 100) / 100, shipping, discount: 0, total: Math.round((subtotal + shipping) * 100) / 100, items: enriched });
});

// ============ API: Orders ============
app.post('/api/orders', (req, res) => {
  const orders = readJSON('orders');
  const order = {
    id: 'ORD-' + crypto.randomUUID().slice(0, 8).toUpperCase(),
    ...req.body,
    status: 'confirmed',
    createdAt: new Date().toISOString()
  };
  orders.push(order);
  writeJSON('orders', orders);
  res.json(order);
});

app.get('/api/orders/:id', (req, res) => {
  const order = readJSON('orders').find(o => o.id === req.params.id);
  if (!order) return res.status(404).json({ error: 'Not found' });
  res.json(order);
});

// ============ API: Stripe Payment ============
app.post('/api/create-payment-intent', async (req, res) => {
  if (!stripe) return res.status(503).json({ error: 'Stripe not configured', clientSecret: null, mode: 'demo' });
  try {
    const { amount } = req.body;
    const paymentIntent = await stripe.paymentIntents.create({
      amount: Math.round(amount * 100),
      currency: 'usd',
      automatic_payment_methods: { enabled: true }
    });
    res.json({ clientSecret: paymentIntent.client_secret, mode: 'live' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============ API: Reviews ============
app.get('/api/reviews', (req, res) => {
  let reviews = readJSON('reviews');
  const { productId } = req.query;
  if (productId) reviews = reviews.filter(r => r.productId === productId);
  res.json(reviews);
});

app.post('/api/reviews', (req, res) => {
  const reviews = readJSON('reviews');
  const review = {
    id: 'r' + Date.now(),
    ...req.body,
    date: new Date().toISOString().split('T')[0],
    helpful: 0,
    verified: true
  };
  reviews.unshift(review);
  writeJSON('reviews', reviews);
  res.json(review);
});

app.post('/api/reviews/:id/helpful', (req, res) => {
  const reviews = readJSON('reviews');
  const review = reviews.find(r => r.id === req.params.id);
  if (!review) return res.status(404).json({ error: 'Not found' });
  review.helpful = (review.helpful || 0) + 1;
  writeJSON('reviews', reviews);
  res.json(review);
});

// ============ API: Subscriptions ============
app.post('/api/subscriptions', (req, res) => {
  const subs = readJSON('subscriptions');
  const sub = {
    id: 'SUB-' + crypto.randomUUID().slice(0, 8).toUpperCase(),
    ...req.body,
    status: 'active',
    createdAt: new Date().toISOString(),
    nextDelivery: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
  };
  subs.push(sub);
  writeJSON('subscriptions', subs);
  res.json(sub);
});

app.get('/api/subscriptions/:email', (req, res) => {
  const subs = readJSON('subscriptions').filter(s => s.email === req.params.email);
  res.json(subs);
});

// ============ API: Quiz ============
app.post('/api/quiz', (req, res) => {
  const { answers } = req.body;
  let skinType = 'normal';
  let concerns = [];
  const oilCount = (answers.q1 === 'oily' ? 1 : 0) + (answers.q2 === 'yes' ? 1 : 0);
  const dryCount = (answers.q1 === 'dry' ? 1 : 0) + (answers.q2 === 'no' ? 1 : 0);

  if (oilCount >= 2) skinType = 'oily';
  else if (dryCount >= 2) skinType = 'dry';
  else if (answers.q1 === 'combination') skinType = 'combination';

  if (answers.q3?.includes('brightening')) concerns.push('brightening');
  if (answers.q3?.includes('acne')) concerns.push('acne');
  if (answers.q3?.includes('aging')) concerns.push('aging');
  if (answers.q3?.includes('redness')) concerns.push('redness');
  if (answers.q3?.includes('texture')) concerns.push('texture');
  if (answers.q3?.includes('dark') || answers.q3?.includes('puffiness')) concerns.push('eyes');
  if (answers.q3?.includes('hydration')) concerns.push('hydration');

  if (answers.q4 === 'glow') concerns.push('brightening');
  if (answers.q4 === 'smooth') concerns.push('texture');
  if (answers.q4 === 'firm') concerns.push('aging');
  if (answers.q4 === 'calm') concerns.push('redness');

  const products = readJSON('products');
  const recommended = products.filter(p => {
    const skinMatch = p.skinTypes.includes('all') || p.skinTypes.includes(skinType);
    return skinMatch;
  });

  const result = { skinType, concerns, recommended: recommended.slice(0, 3) };
  const results = readJSON('quiz-results');
  results.push({ ...result, answers, date: new Date().toISOString() });
  writeJSON('quiz-results', results);

  res.json(result);
});

// ============ API: Contact / Newsletter ============
app.post('/api/newsletter', (req, res) => {
  const { email } = req.body;
  if (!email) return res.status(400).json({ error: 'Email is required' });
  const subs = readJSON('newsletter');
  if (!subs.find(s => s.email === email)) {
    subs.push({ email, date: new Date().toISOString() });
    writeJSON('newsletter', subs);
  }
  res.json({ subscribed: true, email });
});

app.listen(PORT, () => {
  console.log(`AURA server running at http://localhost:${PORT}`);
});
