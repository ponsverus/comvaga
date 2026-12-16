import { Link } from 'react-router';
import { useSupportHref } from '../../../shared/lib/support/supportContext';

export default function HomeFooter({
  isLogged,
  loggedAreaLink,
  loggedAreaLabel,
  showProfessionalAccountLink,
  handleLogoutClick,
}) {
  const supportHref = useSupportHref();

  return (
    <footer className="bg-black py-12 px-4">
      <div className="max-w-7xl mx-auto">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-8 mb-8">
          <div className="flex flex-col justify-start">
            <Link to="/" className="inline-block hover:opacity-75 transition-opacity">
              <img
                src="/comvaga-logo.png"
                alt="Comvaga"
                className="h-16 w-auto object-contain"
              />
            </Link>
            <p className="text-gray-600 text-xs mt-3 uppercase leading-relaxed">
              Sua agenda,<br />matematicamente perfeita.
            </p>
          </div>

          <div>
            <h2 className="uppercase text-white font-normal mb-4">Para você</h2>
            <ul className="space-y-2">
              {isLogged ? (
                <>
                  <li>
                    <Link
                      to={loggedAreaLink}
                      className="text-gray-500 hover:text-primary transition-colors text-sm uppercase"
                    >
                      {loggedAreaLabel}
                    </Link>
                  </li>
                  {showProfessionalAccountLink && (
                    <li>
                      <Link to="/conta-profissional" className="uppercase text-gray-500 hover:text-primary transition-colors text-sm">
                        Minha conta
                      </Link>
                    </li>
                  )}
                  <li>
                    <button
                      type="button"
                      onClick={handleLogoutClick}
                      className="uppercase text-gray-500 hover:text-primary transition-colors text-sm"
                    >
                      Sair
                    </button>
                  </li>
                </>
              ) : (
                <>
                  <li>
                    <Link to="/login" className="uppercase text-gray-500 hover:text-primary transition-colors text-sm">
                      Login
                    </Link>
                  </li>
                  <li>
                    <Link to="/cadastro" className="uppercase text-gray-500 hover:text-primary transition-colors text-sm">
                      Cadastrar grátis
                    </Link>
                  </li>
                  <li>
                    <Link to="/login/parceiro" className="uppercase text-gray-500 hover:text-primary transition-colors text-sm">
                      Login parceiro
                    </Link>
                  </li>
                  <li>
                    <Link to="/cadastro/parceiro" className="uppercase text-gray-500 hover:text-primary transition-colors text-sm">
                      Cadastro parceiro
                    </Link>
                  </li>
                </>
              )}
              <li>
                <a
                  href={supportHref}
                  target="_blank"
                  rel="noreferrer"
                  className="uppercase text-gray-500 hover:text-primary transition-colors text-sm"
                >
                  Suporte
                </a>
              </li>
            </ul>
          </div>

          <div>
            <h2 className="uppercase text-white font-normal mb-4">Empresa</h2>
            <ul className="space-y-2">
              <li>
                <Link to="/sobre" className="uppercase text-gray-400 hover:text-primary transition-colors text-sm">
                  Sobre
                </Link>
              </li>
              <li>
                <Link to="/blog" className="uppercase text-gray-400 hover:text-primary transition-colors text-sm">
                  Blog
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h2 className="uppercase text-white font-normal mb-4">Legal</h2>
            <ul className="space-y-2">
              <li>
                <Link to="/privacidade" className="uppercase text-gray-500 hover:text-primary transition-colors text-sm">
                  Privacidade
                </Link>
              </li>
              <li>
                <Link to="/termos" className="uppercase text-gray-500 hover:text-primary transition-colors text-sm">
                  Termos
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="pt-6">
          <p className="text-gray-600 text-sm">© 2026 COMVAGA. Todos os direitos reservados.</p>
        </div>
      </div>
    </footer>
  );
}
