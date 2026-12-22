import { Route, Routes } from 'react-router-dom'
import Header from './components/Header'
import AuthForm from './pages/AuthForm'
import Home from './pages/Home'

export default function App() {
  return (
    <div className="min-h-screen bg-gray-50 text-gray-900">
      <Header />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/login" element={<AuthForm mode="login" />} />
        <Route path="/signup" element={<AuthForm mode="signup" />} />
      </Routes>
    </div>
  )
}
