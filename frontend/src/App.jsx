import { Route, Routes } from 'react-router-dom'
import Header from './components/Header'
import AuthForm from './pages/AuthForm'
import Catalogue from './pages/Catalogue'
import ProductPage from './pages/ProductPage'

export default function App() {
  return (
    <div className="min-h-screen bg-gray-50 text-gray-900">
      <Header />
      <Routes>
        <Route path="/" element={<Catalogue />} />
        <Route path="/products/:id" element={<ProductPage />} />
        <Route path="/login" element={<AuthForm mode="login" />} />
        <Route path="/signup" element={<AuthForm mode="signup" />} />
      </Routes>
    </div>
  )
}
