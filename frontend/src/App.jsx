import { Route, Routes } from 'react-router-dom'
import Header from './components/Header'
import AuthForm from './pages/AuthForm'
import RequireRole from './components/RequireRole'
import AdminProducts from './pages/admin/AdminProducts'
import ProductForm from './pages/admin/ProductForm'
import AssistantChat from './components/AssistantChat'
import Cart from './pages/Cart'
import Catalogue from './pages/Catalogue'
import Orders from './pages/Orders'
import Wins from './pages/Wins'
import ProductPage from './pages/ProductPage'

export default function App() {
  return (
    <div className="min-h-screen bg-gray-50 text-gray-900">
      <Header />
      <Routes>
        <Route path="/" element={<Catalogue />} />
        <Route path="/products/:id" element={<ProductPage />} />
        <Route path="/admin" element={<RequireRole role="admin"><AdminProducts /></RequireRole>} />
        <Route path="/admin/products/new" element={<RequireRole role="admin"><ProductForm /></RequireRole>} />
        <Route path="/admin/products/:id/edit" element={<RequireRole role="admin"><ProductForm /></RequireRole>} />
        <Route path="/cart" element={<RequireRole role="buyer"><Cart /></RequireRole>} />
        <Route path="/orders" element={<RequireRole role="buyer"><Orders /></RequireRole>} />
        <Route path="/wins" element={<RequireRole role="buyer"><Wins /></RequireRole>} />
        <Route path="/login" element={<AuthForm mode="login" />} />
        <Route path="/signup" element={<AuthForm mode="signup" />} />
      </Routes>
      <AssistantChat />
    </div>
  )
}
