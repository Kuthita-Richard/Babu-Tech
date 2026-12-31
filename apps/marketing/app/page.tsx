/** The company name and the pick-up place are not yet confirmed by the owners. */
const NAME = 'Babu-Tech';
const PORTAL = process.env.NEXT_PUBLIC_PORTAL_URL ?? 'http://127.0.0.1:3001';
/** No lending is advertised until the licence is recorded (System Architecture, licensing rule). */
const LOANS = process.env.LOANS_LICENSED === 'true';

export default function Home() {
  return (
    <div className="wrap">
      <header className="bar glass">
        <span className="brand">{NAME}</span>
        <a className="go" href={PORTAL}>
          Sign in
        </a>
      </header>
      <main>
        <section className="hero">
          <div>
            <h1>Hire a car. Build your software.</h1>
            <p className="lead">Ask online, follow your request, and deal with one team in Kisumu County.</p>
            <a className="go" href={`${PORTAL}/new/rental`}>
              Request a car
            </a>
          </div>
          <div className="glass">
            <h3>How hiring works</h3>
            <ol>
              <li>Sign in with your email. There is no password.</li>
              <li>Choose a car and your dates.</li>
              <li>Our team checks the request and confirms it with you.</li>
            </ol>
          </div>
        </section>
        <h2>What we do</h2>
        <div className="cards">
          <a className="glass" href={`${PORTAL}/new/rental`}>
            <h3>Car hire</h3>
            <p>See the cars we offer with their daily rates, and ask for the dates you need.</p>
          </a>
          <a className="glass" href={`${PORTAL}/new/service`}>
            <h3>Software development</h3>
            <p>Describe what you need. We reply with questions and a written proposal.</p>
          </a>
          {LOANS && (
            <a className="glass" href={`${PORTAL}/new/loan`}>
              <h3>Loans</h3>
              <p>Apply online. Terms and costs are shown before you agree to anything.</p>
            </a>
          )}
        </div>
        <h2>Before you hire</h2>
        <div className="solid">
          <p>
            Have your driving licence number ready. A request is not a booking until our team confirms it.
          </p>
        </div>
      </main>
      <footer>{NAME}, Kisumu County, Kenya</footer>
    </div>
  );
}
